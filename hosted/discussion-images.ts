import { z } from 'zod';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { s3ConditionalReceiptSchema, s3Prefix, s3Key, maxS3ObjectBytes } from '../src/s3-protocol';
import type { BoardBridge } from './board-store';
import type { DiscussionAccess } from './discussion-context';
import type { DiscussionContext } from '../src/discussion-protocol';

const uuid = z.string().uuid();

export const imageSourceSchema = z.object({
  boardId: uuid, objectId: z.string().min(1).max(200), objectRevision: z.string().min(1).max(200),
  imageId: uuid, revision: uuid, digest: z.string().regex(/^[a-f0-9]{64}$/),
  mimeType: z.enum(['image/png', 'image/jpeg', 'image/webp']),
  size: z.number().int().positive().max(maxS3ObjectBytes),
}).strict();
export type ImageSource = z.infer<typeof imageSourceSchema>;
export type ImageBytes = { base64: string; mimeType: ImageSource['mimeType'] };
const hash = (base64: string) => bytesToHex(sha256(Uint8Array.from(atob(base64), c => c.charCodeAt(0))));
const objectSchema = z.object({ key: z.string(), base64: z.string(), size: z.number().int(), contentType: z.string(), etag: z.string().optional(), versionId: z.string().optional() }).strict();

/** Host-owned immutable namespace. No caller-selected storage keys or agent listing.
 * Membership must be checked against the CURRENT board, not a saved discussion.
 * There is deliberately no byte cache: every read verifies the original again.
 */
export class DiscussionImageStore {
  private disposed = false;
  constructor(private bridge: BoardBridge, private connection: { id: string; revision: string; prefix: string },
    private current: () => boolean, private member: (source: ImageSource, signal?: AbortSignal) => Promise<boolean>) {}
  dispose() { this.disposed = true; }
  private check(signal?: AbortSignal) { signal?.throwIfAborted();

    if (this.disposed || !this.current()) throw Error('Image storage authority is no longer active'); }
  private key(source: ImageSource) { return s3Key(`${s3Prefix(this.connection.prefix)}discussion-boards/v1/${source.boardId}/images/${source.imageId}/${source.revision}/original`); }
  private scope() { return { id: this.connection.id, revision: this.connection.revision }; }
  private async call(request: Parameters<BoardBridge>[0], signal?: AbortSignal) { this.check(signal); const result = await this.bridge(request, signal);

    this.check(signal);

    return result; }
  /** Only the app may publish originals; a successful receipt is not board membership. */
  async put(identity: Pick<ImageSource, 'boardId' | 'objectId' | 'objectRevision'>, image: ImageBytes, signal?: AbortSignal): Promise<ImageSource> {
    this.check(signal);
    const source = imageSourceSchema.parse({ ...identity, imageId: crypto.randomUUID(), revision: crypto.randomUUID(), digest: hash(image.base64), mimeType: image.mimeType, size: atob(image.base64).length });
    const key = this.key(source);
    const receipt = s3ConditionalReceiptSchema.parse(await this.call({ operation: 's3ConditionalUpload', ...this.scope(), key, base64: image.base64, contentType: source.mimeType, condition: { absent: true } }, signal));

    if (receipt.key !== key || receipt.size !== source.size) throw Error('Wrong immutable image receipt');

    const result = await this.readOriginal(source, signal);

    if (result.etag !== receipt.etag) throw Error('Image readback provenance mismatch');

    return source;
  }
  private async readOriginal(source: ImageSource, signal?: AbortSignal) {
    const key = this.key(source);
    const object = objectSchema.parse(await this.call({ operation: 's3Read', ...this.scope(), key }, signal));

    if (object.key !== key || object.size !== source.size || atob(object.base64).length !== source.size || object.contentType !== source.mimeType || hash(object.base64) !== source.digest) throw Error('Exact original image unavailable: provenance mismatch');

    return object;
  }
  access(scope: string, current: () => boolean, provenance: (context: DiscussionContext, signal?: AbortSignal) => Promise<ImageSource>,
    crop: (original: ImageBytes, region: NonNullable<DiscussionContext['region']>, signal?: AbortSignal) => Promise<ImageBytes>): DiscussionAccess {
    return { scope, current, read: async (context, variant, signal) => {
      this.check(signal);

        if (!current()) throw Error('Discussion authority changed');

      const source = imageSourceSchema.parse(await provenance(context, signal));

      if (source.boardId !== context.boardId || source.objectId !== context.objectId || source.objectRevision !== context.objectRevision || source.imageId !== context.source?.imageId || source.revision !== context.source.revision) throw Error('Admitted source provenance changed');

      const original = await this.resolve(source, signal);
      const result = variant === 'original' ? original : context.region ? await crop(original, context.region, signal) : undefined;

      if (!result) throw Error('Admitted crop unavailable');

      // Even a previously rendered crop is revoked with its exact board source.
      await this.resolve(source, signal); this.check(signal);

      if (!current()) throw Error('Discussion authority changed');

      return result;
    } };
  }
  async resolve(input: ImageSource, signal?: AbortSignal): Promise<ImageBytes> {
    const source = imageSourceSchema.parse(input);

    this.check(signal);

    if (!await this.member(source, signal)) throw Error('Exact board image is unavailable or replaced');

    this.check(signal);
    const original = await this.readOriginal(source, signal);

    // Revocation or board replacement may overtake the network read.
    if (!await this.member(source, signal)) throw Error('Exact board image is unavailable or replaced');

    this.check(signal);

    return { base64: original.base64, mimeType: source.mimeType };
  }
}
