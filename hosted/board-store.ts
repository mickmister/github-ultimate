import { z } from 'zod';
import { boardDocumentSchema } from '../src/board-document';
import { storageOutcomeCapability, StorageOutcomeError } from '../src/storage-outcome-contract';
import { s3ConditionalReceiptSchema, s3HeadResultSchema, s3ETag, s3Key, s3Prefix, type S3HostedRequest, type S3HeadResult } from '../src/s3-protocol';

const identity = z.string().min(1).max(200);
const source = z.object({ imageId: identity, revision: identity }).strict();
const context = z.object({
  objectId: identity, objectRevision: identity, source: source.optional(),
  region: z.object({ id: identity, revision: identity, x: z.number().nonnegative(), y: z.number().nonnegative(), width: z.number().positive(), height: z.number().positive() }).strict().optional(),
  session: z.object({ storageScope: identity, sessionId: identity, reference: z.string().min(1).max(2048) }).strict().optional(),
}).strict().refine(c => !c.region || !!c.source, 'Region requires exact source identity');

export const boardPayloadSchema = z.union([z.object({ contexts: z.array(context).max(1000) }).strict(), boardDocumentSchema]);
export type BoardPayload = z.infer<typeof boardPayloadSchema>;
const headSchema = z.object({ kind: z.literal('discussion-board-head'), version: z.literal(1), boardId: z.string().uuid(), revisionId: z.string().uuid(), revisionKey: z.string().max(1024) }).strict();
const revisionSchema = z.object({ kind: z.literal('discussion-board-revision'), version: z.literal(1), boardId: z.string().uuid(), revisionId: z.string().uuid(), base: z.string().uuid().nullable(), sourcePolicy: z.literal('require_board_source'), payload: boardPayloadSchema }).strict();

export type BoardBase = Readonly<{ etag: string; revisionId: string }> | null;
export type BoardSnapshot = { base: Exclude<BoardBase, null>; payload: BoardPayload };
export type BoardAttempt = { revisionId: string; revisionKey: string; headBase64: string; base: BoardBase };
export class BoardConflict extends Error { constructor() { super('Board changed remotely. Local edits are retained; reload or recover deliberately.'); } }
export class BoardWriteUncertain extends Error {
  constructor(public readonly attempt: BoardAttempt) { super('Board delivery is unconfirmed. Use read-only reconciliation; do not automatically replay.'); }
}
export type BoardBridge = (request: S3HostedRequest, signal?: AbortSignal) => Promise<unknown>;

const encode = (value: unknown) => { const bytes = new TextEncoder().encode(JSON.stringify(value)); let text = '';

  for (const b of bytes) text += String.fromCharCode(b);

  return btoa(text); };

const decode = (value: string) => JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(atob(value), c => c.charCodeAt(0))));
const readSchema = z.object({ key: z.string(), base64: z.string(), size: z.number().int().nonnegative(), etag: z.string().optional(), contentType: z.string(), versionId: z.string().optional() }).strict();

/** Dedicated board namespace, never Pi's checkpoint namespace. Bind to current device authority. */
export class BoardStore {
  readonly root: string;
  readonly headKey: string;
  private disposed = false;
  private ready = false;
  constructor(private bridge: BoardBridge, private connection: { id: string; revision: string; prefix: string }, readonly boardId: string, private current: () => boolean = () => true) {
    z.string().uuid().parse(boardId);
    this.root = s3Key(`${s3Prefix(connection.prefix)}discussion-boards/v1/${boardId}/`);
    this.headKey = `${this.root}head.json`;
  }
  dispose() { this.disposed = true; this.ready = false; }
  private check(signal?: AbortSignal) { signal?.throwIfAborted();

    if (this.disposed || !this.current()) throw Error('Board storage scope is no longer active'); }
  private async call(request: S3HostedRequest, signal?: AbortSignal) { this.check(signal); const result = await this.bridge(request, signal);

    this.check(signal);

    return result; }
  async capabilities(signal?: AbortSignal) {
    const result = z.object({ protocolVersion: z.literal(1), capabilities: z.array(z.string()) }).parse(await this.call({ operation: 's3Capabilities' }, signal));

    if (!['s3Head', 's3ConditionalUpload', storageOutcomeCapability].every(c => result.capabilities.includes(c))) throw Error('Host lacks conditional board storage support. No fallback.');

    this.ready = true;
  }
  private scope() { return { id: this.connection.id, revision: this.connection.revision }; }
  async head(signal?: AbortSignal): Promise<S3HeadResult> {
    const head = s3HeadResultSchema.parse(await this.call({ operation: 's3Head', ...this.scope(), key: this.headKey }, signal));

    if (head.key !== this.headKey) throw Error('Wrong HEAD receipt');

    return head;
  }
  private async read(key: string, signal?: AbortSignal) {
    const object = readSchema.parse(await this.call({ operation: 's3Read', ...this.scope(), key }, signal));

    if (object.key !== key || Uint8Array.from(atob(object.base64)).length !== object.size) throw Error('Wrong read receipt');

    return object;
  }
  async load(signal?: AbortSignal): Promise<BoardSnapshot | null> {
    const validator = await this.head(signal);

    if ('missing' in validator) return null;

    const object = await this.read(this.headKey, signal);

    if (object.etag !== validator.etag) throw new BoardConflict();

    const head = headSchema.parse(decode(object.base64));

    if (head.boardId !== this.boardId || head.revisionKey !== `${this.root}revisions/${head.revisionId}.json`) throw Error('Invalid board revision reference');

    const revision = revisionSchema.parse(decode((await this.read(head.revisionKey, signal)).base64));

    if (revision.boardId !== this.boardId || revision.revisionId !== head.revisionId) throw Error('Board revision identity mismatch');

    return { base: { etag: validator.etag, revisionId: head.revisionId }, payload: revision.payload };
  }
  async save(payload: BoardPayload, base: BoardBase, signal?: AbortSignal): Promise<BoardSnapshot> {
    // Validate the COMPLETE serialized object before even capability effects.
    payload = boardPayloadSchema.parse(payload);

    if (new TextEncoder().encode(JSON.stringify(payload)).length > 4 * 1024 * 1024) throw Error('Board document exceeds the 4 MiB limit');

    if (!this.ready) await this.capabilities(signal);

    if (base) base = z.object({ etag: s3ETag, revisionId: z.string().uuid() }).strict().parse(base);

    const revisionId = crypto.randomUUID(), revisionKey = `${this.root}revisions/${revisionId}.json`;
    const revision = { kind: 'discussion-board-revision', version: 1, boardId: this.boardId, revisionId, base: base?.revisionId ?? null, sourcePolicy: 'require_board_source', payload };
    const revisionBase64 = encode(revision);
    const headBase64 = encode({ kind: 'discussion-board-head', version: 1, boardId: this.boardId, revisionId, revisionKey });
    const attempt = { revisionId, revisionKey, headBase64, base };
    // A denied readback cannot reject an already accepted immutable write. Keep
    // its attempt, while retaining actual conditional PUT rejection semantics.
    let readingRevision = false;

    // Orphan immutable revisions are safe after conflict/uncertainty. Never delete or replay automatically.
    try {
      const receipt = s3ConditionalReceiptSchema.parse(await this.call({ operation: 's3ConditionalUpload', ...this.scope(), key: revisionKey, base64: revisionBase64, contentType: 'application/json', condition: { absent: true } }, signal));

      if (receipt.key !== revisionKey || receipt.size !== atob(revisionBase64).length) throw Error('Wrong revision receipt');

      readingRevision = true;
      const readback = await this.read(revisionKey, signal);

      if (readback.base64 !== revisionBase64 || readback.etag !== receipt.etag) throw Error('Revision readback mismatch');

      readingRevision = false;
      const head = s3ConditionalReceiptSchema.parse(await this.call({ operation: 's3ConditionalUpload', ...this.scope(), key: this.headKey, base64: headBase64, contentType: 'application/json', condition: base ? { etag: base.etag } : { absent: true } }, signal));

      if (head.key !== this.headKey || head.size !== atob(headBase64).length) throw Error('Wrong head receipt');

      return { base: { etag: head.etag, revisionId }, payload };
    } catch (error) {
      if (!readingRevision && error instanceof StorageOutcomeError) {
        if (error.outcome === 'conflict') throw new BoardConflict();

        if (error.outcome === 'denied') throw error;
      }

      throw new BoardWriteUncertain(attempt);
    }
  }
  /** Read-only, including after lost acknowledgement. Absence is not authorization to replay. */
  async reconcile(attempt: BoardAttempt, signal?: AbortSignal): Promise<{ status: 'published' | 'not-current'; snapshot: BoardSnapshot | null }> {
    const snapshot = await this.load(signal);

    return { status: snapshot?.base.revisionId === attempt.revisionId ? 'published' : 'not-current', snapshot };
  }
}

/** Foreground owner stops this on suspend, disposal or scope change. One poll at a time, even across restarts. */
export class BoardPoller {
  private abort?: AbortController;
  private timer?: ReturnType<typeof setTimeout>;
  private inFlight = false;
  constructor(private store: BoardStore, private observed: () => string | null, private dirty: () => boolean,
    private changed: (head: S3HeadResult, disposition: 'remote-change' | 'dirty-conflict') => void,
    private failed: (error: unknown) => void, private interval = 5000) {}
  start() { this.stop(); this.abort = new AbortController(); void this.poll(this.abort); }
  stop() { this.abort?.abort(); this.abort = undefined;

    if (this.timer) clearTimeout(this.timer);

    this.timer = undefined; }
  dispose() { this.stop(); }
  private async poll(owner: AbortController) {
    if (owner.signal.aborted) return;

    if (!this.inFlight) {
      this.inFlight = true;

      try {
        const head = await this.store.head(owner.signal);

        if (!owner.signal.aborted && ('missing' in head ? null : head.etag) !== this.observed()) this.changed(head, this.dirty() ? 'dirty-conflict' : 'remote-change');
      } catch (error) { if (!owner.signal.aborted) this.failed(error); }
      finally { this.inFlight = false; }
    }

    if (!owner.signal.aborted) this.timer = setTimeout(() => void this.poll(owner), this.interval);
  }
}
