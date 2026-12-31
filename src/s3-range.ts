import { z } from 'zod';
import { ConnectionError } from './connections';

const identity = { id: z.string().uuid(), revision: z.string().uuid() };
const generation = z.string().uuid();

export const s3RangeSchema = z.discriminatedUnion('operation', [
  z.object({ operation: z.literal('s3ValidateRange'), ...identity }).strict(),
  z.object({ operation: z.literal('s3CancelRange'), ...identity, generation, requestId: z.string().uuid() }).strict(),
  z.object({ operation: z.literal('s3ReadRange'), ...identity, generation, requestId: z.string().uuid(), key: z.string().min(1).max(1024), start: z.number().int().safe().nonnegative(), end: z.number().int().safe().positive(), expectedSize: z.number().int().safe().positive().max(64 * 1024 * 1024) }).strict(),
]);
export type RangeRequest = z.infer<typeof s3RangeSchema>;

export function rangeBounds(start: number, end: number, size: number) {
  if (![start, end, size].every(Number.isSafeInteger) || start < 0 || start >= end || end > size || size > 64 * 1024 * 1024 || end - start > 256 * 1024) throw new ConnectionError('Invalid bounded S3 range.');
}

/** No whole-object fallback, cache, decompression or provider body diagnostics. */
export async function exactRangeBytes(response: Response, start: number, end: number, size: number, signal: AbortSignal) {
  const reject = async () => { await response.body?.cancel().catch(() => {});

    throw new ConnectionError('Invalid S3 range response.'); };

  if (response.status !== 206 || response.headers.get('Content-Range') !== `bytes ${start}-${end - 1}/${size}` || response.headers.has('Content-Encoding') && response.headers.get('Content-Encoding') !== 'identity' || response.headers.has('Content-Length') && response.headers.get('Content-Length') !== String(end - start) || !response.body) return reject();

  const reader = response.body.getReader(), bytes = new Uint8Array(end - start);
  let length = 0;

  const cancel = () => { void reader.cancel().catch(() => {}); };

  signal.addEventListener('abort', cancel, { once: true });

  try {
    signal.throwIfAborted();

    while (true) {
      const { done, value } = await reader.read();

      signal.throwIfAborted();

      if (done) break;

      if (length + value.length > bytes.length) throw new ConnectionError('Invalid S3 range response.');

      bytes.set(value, length); length += value.length;
    }

    if (length !== bytes.length) throw new ConnectionError('Invalid S3 range response.');

    return bytes;
  } finally { signal.removeEventListener('abort', cancel); await reader.cancel().catch(() => {}); reader.releaseLock(); }
}

/** Reusable trusted broker contract. Deliberately not advertised by production
 * s3Capabilities until extension/native cancellation adapters are qualified.
 * Admission rejects overflow (no unbounded queue); controls never use S3 tail. */
export class S3RangeBroker {
  private pending = new Map<string, { document: string; controller: AbortController }>();
  constructor(private authorize: (document: string, request: RangeRequest) => Promise<string>, private fetchRange: (document: string, request: Extract<RangeRequest, { operation: 's3ReadRange' }>, signal: AbortSignal) => Promise<Response>) {}
  cancelAll() { for (const item of this.pending.values()) item.controller.abort(); this.pending.clear(); }
  async handle(document: string, input: unknown, current = () => true) {
    const request = s3RangeSchema.parse(input);
    const owner = JSON.stringify([document, request.id, request.revision, 'generation' in request ? request.generation : '']);
    const key = JSON.stringify([owner, 'requestId' in request ? request.requestId : '']);

    // Cancel can affect only an already admitted request with exactly this owner.
    // It returns no metadata/data and remains useful after a grant is revoked.
    if (request.operation === 's3CancelRange') {
      if (!current()) throw new ConnectionError('S3 document changed.');

      this.pending.get(key)?.controller.abort(); this.pending.delete(key);

      return null;
    }

    if (!current()) throw new ConnectionError('S3 document changed.');

    if (request.operation === 's3ValidateRange') {
      const generation = await this.authorize(document, request);

      if (!current()) throw new ConnectionError('S3 document changed.');

      return { generation };
    }

    rangeBounds(request.start, request.end, request.expectedSize);

    if (this.pending.has(key) || this.pending.size >= 8 || [...this.pending.values()].filter(x => x.document === document).length >= 2) throw new ConnectionError('S3 range admission is busy.');

    const controller = new AbortController(), entry = { document, controller };

    this.pending.set(key, entry);
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(30000)]);

    const valid = async () => {
      signal.throwIfAborted();

      if (!current()) throw new ConnectionError('S3 document changed.');

      const generation = await this.authorize(document, request);

      signal.throwIfAborted();

      if (!current() || generation !== request.generation) throw new ConnectionError('S3 range authorization changed.');
    };

    let abort!: () => void;
    const cancelled = new Promise<never>((_, reject) => { abort = () => reject(new ConnectionError('S3 range cancelled or timed out.')); signal.addEventListener('abort', abort, { once: true }); });

    const work = async () => {
      await valid();
      const response = await this.fetchRange(document, request, signal);

      if (signal.aborted) { await response.body?.cancel().catch(() => {}); signal.throwIfAborted(); }

      const bytes = await exactRangeBytes(response, request.start, request.end, request.expectedSize, signal);

      await valid();

      if (!current()) throw new ConnectionError('S3 document changed before release.');

      let raw = '';

      for (let at = 0; at < bytes.length; at += 16384) raw += String.fromCharCode(...bytes.subarray(at, at + 16384));

      return { requestId: request.requestId, generation: request.generation, start: request.start, end: request.end, expectedSize: request.expectedSize, base64: btoa(raw) };
    };

    try { return await Promise.race([work(), cancelled]); }
    catch { throw new ConnectionError('S3 range failed, cancelled or access changed.'); }
    finally { signal.removeEventListener('abort', abort);

      if (this.pending.get(key) === entry) this.pending.delete(key); }
  }
}
