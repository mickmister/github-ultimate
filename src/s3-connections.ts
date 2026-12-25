import { XMLParser } from 'fast-xml-parser';
import { z } from 'zod';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { utf8Encode, utf8Text } from './utf8';
import { ConnectionError, S3ConditionalError } from './connection-errors';
import { loadedDocument, matchesGrant, trustedSubpath, type HostedGrant } from './hosted-access';
import { trustedOrigin } from './hosted-protocol';
import { maxS3ObjectBytes, s3BucketURL, s3HostedSchema, s3Key, s3Prefix, s3SettingsSchema, s3ConfigurationSchema, backblaze, cloudflareR2, type S3Configuration, type PublicS3Connection, type S3Listing, type S3Object } from './s3-protocol';
import type { CacheScope, WorkspaceCache } from './workspace-cache';
import { maxPiTelemetryBytes, piTelemetrySchema } from './pi-telemetry-protocol';
import { S3RangeBroker, type RangeRequest } from './s3-range';
import { s3ETag } from './s3-protocol';
import { storageOutcomeCapability } from './storage-outcome-contract';

export { S3ConditionalError } from './connection-errors';

export type S3ConnectionRecord = S3Configuration & { id: string; revision: string; hostedGrants: HostedGrant[] };
export interface S3ConnectionStore {
  all(): Promise<S3ConnectionRecord[]>;
  get(id: string): Promise<S3ConnectionRecord | undefined>;
  put(record: S3ConnectionRecord): Promise<void>;
  remove(id: string): Promise<void>;
}
const cachedObjectSchema = z.object({ key: z.string().max(1024), size: z.number().int().min(0).max(maxS3ObjectBytes), contentType: z.string().max(1000), base64: z.string().max(Math.ceil(maxS3ObjectBytes / 3) * 4).regex(/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/), etag: z.string().optional(), versionId: z.string().optional() });
const cachedListingSchema = z.object({ objects: z.array(z.object({ key: z.string().max(1024), size: z.number().int().nonnegative(), etag: z.string().optional(), versionId: z.string().optional() })).max(100), continuationToken: z.string().max(8192).optional() });

function publicConnection(record: S3ConnectionRecord): PublicS3Connection {
  const { id, revision, name, endpoint, region, bucket, addressing, prefix, allowRead, allowUpload, allowOverwrite, hostedGrants } = record;

  return { id, revision, name, endpoint, region, bucket, addressing, prefix, allowRead, allowUpload, allowOverwrite, hostedGrants };
}

async function boundedBytes(response: Response, limit: number): Promise<Uint8Array> {
  if (Number(response.headers.get('Content-Length')) > limit) { await response.body?.cancel();

    throw new ConnectionError('S3 response exceeded the size limit.'); }

  const reader = response.body?.getReader();

  if (!reader) return new Uint8Array();

  const chunks: Uint8Array[] = []; let size = 0;

  try {
    while (true) {
      const { value, done } = await reader.read();

      if (done) break;

      size += value.length;

      if (size > limit) { await reader.cancel();

        throw new ConnectionError('S3 response exceeded the size limit.'); }

      chunks.push(value);
    }
  } finally { reader.releaseLock(); }

  const bytes = new Uint8Array(size); let offset = 0;

  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }

  return bytes;
}

function base64(bytes: Uint8Array) {
  let raw = '';

  for (let i = 0; i < bytes.length; i += 16384) raw += String.fromCharCode(...bytes.subarray(i, i + 16384));

  return btoa(raw);
}

// Credentials and SigV4 signing stay in the privileged broker. Hosted requests
// never select endpoints/headers, and replies never contain credentials.
export class S3Connections {
  private tail: Promise<unknown> = Promise.resolve();
  private epoch = 0;
  private authorizationGeneration: string;
  private ranges = new S3RangeBroker(async (documentURL, request) => {
    await this.rangeRecord(documentURL, request);

    return this.authorizationGeneration;
  }, async (documentURL, request, signal) => {
    const record = await this.rangeRecord(documentURL, request);

    signal.throwIfAborted();
    const url = s3BucketURL(record);

    url.pathname += s3Key(request.key).split('/').map(encodeURIComponent).join('/');
    const init: RequestInit = { headers: { Range: `bytes=${request.start}-${request.end - 1}` } };
    const signed = this.signer ? await this.signer(record, url, init) : await new (await import('aws4fetch')).AwsClient({ accessKeyId: record.accessKeyId, secretAccessKey: record.secretAccessKey, sessionToken: record.sessionToken, service: 's3', region: record.region, retries: 0 }).sign(url, { ...init, aws: { allHeaders: true } });

    signal.throwIfAborted();

    // The range broker validates status/headers/body; no provider errors escape.
    return this.fetcher(signed, { credentials: 'omit', redirect: 'error', cache: 'no-store', signal });
  });
  private async rangeRecord(documentURL: string, request: RangeRequest) {
    const document = loadedDocument(documentURL), record = await this.store.get(request.id);

    if (!record || record.revision !== request.revision || !record.allowRead || !record.hostedGrants.some(grant => matchesGrant(grant, document))) throw new ConnectionError('S3 range access is unavailable.');

    if (!await this.hasHostAccess(s3BucketURL(record).origin)) throw new ConnectionError('S3 endpoint access was revoked.');

    if (request.operation === 's3ReadRange' && !s3Key(request.key).startsWith(record.prefix)) throw new ConnectionError('S3 range key is outside the allowed prefix.');

    return record;
  }
  /** Experimental reusable host entry; not yet a production bridge capability. */
  handleRange(documentURL: string, input: unknown, current = () => true) { return this.ranges.handle(loadedDocument(documentURL).href, input, current); }
  cancelRanges() { this.authorizationGeneration = this.newId(); this.ranges.cancelAll(); }
  constructor(private store: S3ConnectionStore, private fetcher: typeof fetch = (...args) => fetch(...args), private hasHostAccess: (origin: string) => Promise<boolean> = async () => true, private cache?: WorkspaceCache, private newId: () => string = () => crypto.randomUUID(), private signer?: (record: S3ConnectionRecord, url: URL, init: RequestInit) => Promise<Request>, private timeout = (ms: number) => AbortSignal.timeout(ms)) { this.authorizationGeneration = this.newId(); }
  private serialize<T>(work: () => Promise<T>) {
    const result = this.tail.catch(() => {}).then(work);

    this.tail = result;

    return result;
  }
  handle(input: unknown) {
    const request = s3SettingsSchema.parse(input);

    if (request.operation !== 'list') { this.epoch++; this.cancelRanges(); }

    return this.serialize(async () => {
      if (request.operation === 'list') return (await this.store.all()).map(publicConnection);

      if (request.operation === 'add' || request.operation === 'update') {
        const existing = request.operation === 'update' ? await this.store.get(request.id) : undefined;

        if (request.operation === 'update' && !existing) throw new ConnectionError('S3 connection no longer exists.');

        const fields: Record<string, unknown> = { ...request };

        delete fields.operation; delete fields.id;
        const config = s3ConfigurationSchema.parse({ ...fields,
          accessKeyId: request.accessKeyId ?? existing?.accessKeyId,
          secretAccessKey: request.secretAccessKey ?? existing?.secretAccessKey,
          sessionToken: request.sessionToken ?? existing?.sessionToken,
        });
        const target = s3BucketURL(config);

        if (!await this.hasHostAccess(target.origin)) throw new ConnectionError('Browser host access to the S3 endpoint was not granted.');

        const record: S3ConnectionRecord = { ...config, endpoint: new URL(config.endpoint).href, prefix: s3Prefix(config.prefix), id: existing?.id ?? this.newId(), revision: this.newId(), hostedGrants: existing?.hostedGrants ?? [] };

        await this.store.put(record);

        if (existing) await this.cache?.clearConnection(`s3:${record.id}`).catch(() => {});

        return publicConnection(record);
      }

      const record = await this.store.get(request.id);

      if (!record) throw new ConnectionError('S3 connection no longer exists.');

      if (request.operation === 'remove') { await this.store.remove(record.id); await this.cache?.clearConnection(`s3:${record.id}`).catch(() => {});

        return null; }

      const grant = { origin: trustedOrigin(request.origin), subpath: trustedSubpath(request.subpath) };

      if (request.operation === 'grantOrigin') {
        const replace = request.replace && { origin: trustedOrigin(request.replace.origin), subpath: trustedSubpath(request.replace.subpath) };

        record.hostedGrants = record.hostedGrants.filter(item => !replace || item.origin !== replace.origin || item.subpath !== replace.subpath);

        if (!record.hostedGrants.some(item => item.origin === grant.origin && item.subpath === grant.subpath)) record.hostedGrants.push(grant);
      } else record.hostedGrants = record.hostedGrants.filter(item => item.origin !== grant.origin || item.subpath !== grant.subpath);

      await this.store.put(record);

      if (request.operation === 'revokeOrigin') await this.cache?.clearConnection(`s3:${record.id}`).catch(() => {});

      return publicConnection(record);
    }).finally(() => { if (request.operation !== 'list') this.cancelRanges(); });
  }
  /** Native foreground authority is an in-process entry, never a URL grant. */
  handleNative(input: unknown, current: () => boolean) {
    const request = s3HostedSchema.parse(input);

    if (!['s3Capabilities', 's3Connections', 's3List', 's3Read', 's3Head', 's3ConditionalUpload', 's3Checkpoint', 's3PiTelemetry'].includes(request.operation)) throw new ConnectionError('Unsupported native chat storage operation.');

    return this.execute(undefined, request, current);
  }
  handleHosted(documentURL: string, input: unknown, current: () => boolean = () => true) { return this.execute(loadedDocument(documentURL), input, current); }
  private execute(document: URL | undefined, input: unknown, current: () => boolean) {
    const request = s3HostedSchema.parse(input);
    const epoch = this.epoch;
    const conditional = request.operation === 's3Head' || request.operation === 's3ConditionalUpload';
    let effectMayHaveExecuted = false;

    return this.serialize(async () => {
      if (!current() || epoch !== this.epoch) throw conditional ? new S3ConditionalError('denied', 'S3 document or access changed before transmission.') : new ConnectionError('S3 document or access changed.');

      const approved = (await this.store.all()).filter(record => !document || record.hostedGrants.some(grant => matchesGrant(grant, document)));

      // Public protocol information; data operations still require their own
      // original-document grant. S3-only readers need no GitHub connection.
      if (request.operation === 's3Capabilities') return { protocolVersion: 1, capabilities: ['s3AllowMissing', 's3Head', 's3ConditionalUpload', storageOutcomeCapability] };

      if (request.operation === 's3Connections') return approved.map(publicConnection);

      const narrow = request.operation === 's3Head' || request.operation === 's3ConditionalUpload';
      const unavailable = (message: string) => narrow ? new S3ConditionalError('denied', message) : new ConnectionError(message);
      const record = approved.find(item => item.id === request.id);

      if (!record) throw unavailable('S3 connection is not approved for the original document path.');

      if (record.revision !== request.revision) throw unavailable('S3 configuration changed. Reconnect storage before reading or uploading; no fallback was used.');

      const upload = request.operation === 's3ConditionalUpload' || request.operation === 's3Upload' || request.operation === 's3Checkpoint' || request.operation === 's3PiTelemetry' || request.operation === 's3ClientTelemetry';

      if (upload ? !record.allowUpload : !record.allowRead) throw unavailable('This S3 operation is not enabled for the connection.');

      const url = s3BucketURL(record);

      if (!await this.hasHostAccess(url.origin)) throw unavailable('Browser host access to the S3 endpoint was revoked.');

      if (request.operation === 's3PiTelemetry' || request.operation === 's3ClientTelemetry') {
        const bytes = Uint8Array.from(atob(request.base64), char => char.charCodeAt(0));

        if (base64(bytes) !== request.base64) throw new ConnectionError('Invalid Pi telemetry bytes or exceeds 128 KiB.');

        if (request.operation === 's3ClientTelemetry' && !record.allowRead) throw new ConnectionError('Client diagnostics require readable storage for later handoff.');

        return this.writeTelemetry(record, request.operation === 's3ClientTelemetry' ? request.pageId : request.sessionId, bytes, current, request.operation === 's3ClientTelemetry' ? 'client' : 'agent');
      }

      if (request.operation === 's3Checkpoint') {
        if (record.allowOverwrite || !record.allowRead) throw new ConnectionError('Checkpoints require reads/uploads enabled and overwrites disabled.');

        const bytes = Uint8Array.from(atob(request.base64), char => char.charCodeAt(0));

        if (base64(bytes) !== request.base64 || bytes.length > 4 * 1024 * 1024) throw new ConnectionError('Invalid checkpoint bytes or exceeds 4 MiB.');

        const header = z.object({ kind: z.literal('browser-pi-checkpoint'), session_id: z.literal(request.sessionId) }).safeParse(JSON.parse(utf8Text(bytes)));

        if (!header.success) throw new ConnectionError('Checkpoint session identity mismatch.');

        const digest = bytesToHex(sha256(bytes));
        const key = s3Key(`${record.prefix}pi-sessions/${request.sessionId}/${new Date().toISOString().replace(/[:.]/g, '-')}-${this.newId()}-${digest}.json`);

        url.pathname += key.split('/').map(encodeURIComponent).join('/');
        const versioned = backblaze(record.endpoint);
        const response = await this.send(record, url, { method: 'PUT', body: bytes.buffer, headers: { 'Content-Type': 'application/json', ...(!versioned ? { 'If-None-Match': '*' } : {}) } }, false, current);

        await response.body?.cancel();
        const rawVersionId = cloudflareR2(record.endpoint) ? null : response.headers.get('x-amz-version-id');
        const versionId = rawVersionId && rawVersionId !== 'null' ? rawVersionId : undefined;

        if (versioned && (!versionId || versionId === 'null')) throw new ConnectionError('Backblaze did not return a checkpoint version ID. Save was not verified.');

        await this.cache?.clearConnection(`s3:${record.id}`).catch(() => {});

        return { key, size: bytes.length, versionId, sha256: digest };
      }

      if (cloudflareR2(record.endpoint) && (request.operation === 's3List' && request.versions || request.operation === 's3Read' && request.versionId)) throw new ConnectionError('R2 does not support version-specific object operations.');

      const path = s3Key(request.operation === 's3List' ? request.prefix ?? record.prefix : request.key);

      if (!path.startsWith(record.prefix)) throw new ConnectionError('The object key or listing prefix is outside this connection’s allowed prefix.');

      if (request.operation === 's3Head' || request.operation === 's3ConditionalUpload') {
        const authorize = async () => {
          const latest = await this.store.get(record.id);

          if (!current() || epoch !== this.epoch || !latest || latest.revision !== record.revision ||
            (document && !latest.hostedGrants.some(grant => matchesGrant(grant, document))) ||
            !(upload ? latest.allowUpload : latest.allowRead) ||
            (request.operation === 's3ConditionalUpload' && 'etag' in request.condition && !latest.allowOverwrite) ||
            !await this.hasHostAccess(url.origin)) throw new S3ConditionalError(effectMayHaveExecuted ? 'uncertain' : 'denied', 'S3 conditional access changed or is not enabled.');
        };

        await authorize();
        url.pathname += path.split('/').map(encodeURIComponent).join('/');
        let init: RequestInit = { method: 'HEAD' };
        let size = 0;

        if (request.operation === 's3ConditionalUpload') {
          if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(request.base64)) throw new ConnectionError('Upload must contain canonical base64 bytes.');

          const bytes = Uint8Array.from(atob(request.base64), c => c.charCodeAt(0));

          size = bytes.length;

          if (base64(bytes) !== request.base64 || size > maxS3ObjectBytes) throw new ConnectionError('Invalid upload bytes or size.');

          init = { method: 'PUT', body: bytes.buffer, headers: { 'Content-Type': request.contentType,
            ...('etag' in request.condition ? { 'If-Match': request.condition.etag } : { 'If-None-Match': '*' }) } };
        }

        const response = await this.send(record, url, init, true, current, true, authorize, () => { effectMayHaveExecuted = upload; });

        await response.body?.cancel();
        await authorize();

        if (response.status === 404 && !upload) return { key: path, missing: true as const };

        if (response.status !== 200) throw new S3ConditionalError('uncertain', 'Unexpected conditional receipt status. Reconcile read-only.');

        const etag = s3ETag.safeParse(response.headers.get('ETag'));
        const length = response.headers.get('Content-Length');

        if (!etag.success || (!upload && (length === null || !/^\d+$/.test(length) || !Number.isSafeInteger(Number(length)))))
          throw new S3ConditionalError('uncertain', 'S3 returned an invalid validator or receipt. Reconcile read-only; do not replay writes.');

        return { key: path, etag: etag.data, size: upload ? size : Number(length) };
      }

      const scope: CacheScope = { connection: `s3:${record.id}`, account: 0, installation: 0, generation: record.revision, repository: record.endpoint + record.bucket, workspace: record.prefix, namespace: 'metadata' };
      const resource = JSON.stringify([request.operation, path, request.operation === 's3List' ? request.versions ? ['versions', request.continuationToken ?? ''] : request.continuationToken ?? '' : request.operation === 's3Read' && request.versionId ? ['version', request.versionId] : '']);
      const candidate = upload ? undefined : await this.cache?.get(scope, resource);
      const parsed = z.object({ result: request.operation === 's3List' ? cachedListingSchema : cachedObjectSchema, etag: z.string().max(8192).optional() }).safeParse(candidate);
      let cached = parsed.success ? parsed.data : undefined;

      if (cached) {
        const result = cached.result;

        if ('objects' in result ? result.objects.some(object => !object.key.startsWith(path)) : result.key !== path || request.operation === 's3Read' && request.versionId && request.versionId !== result.versionId || result.base64.length / 4 * 3 - (result.base64.endsWith('==') ? 2 : result.base64.endsWith('=') ? 1 : 0) !== result.size) cached = undefined;
      }

      if (candidate !== undefined && !cached) await this.cache?.remove(scope, resource).catch(() => {});

      if (request.operation !== 's3Upload' && request.cacheOnly) {
        if (!cached) throw new ConnectionError('No persisted S3 read is available.');

        return cached.result;
      }

      if (request.operation === 's3List') {
        if (request.versions) {
          url.searchParams.set('versions', ''); url.searchParams.set('max-keys', '100'); url.searchParams.set('prefix', path); url.searchParams.set('encoding-type', 'url');

          if (request.continuationToken) {
            const marker = z.object({ key: z.string().max(1024), version: z.string().max(2000) }).strict().parse(JSON.parse(request.continuationToken));

            if (!marker.key.startsWith(path)) throw new ConnectionError('Invalid version-list continuation.');

            url.searchParams.set('key-marker', marker.key); url.searchParams.set('version-id-marker', marker.version);
          }

          const response = await this.send(record, url);
          const xml = new TextDecoder('utf-8', { fatal: true }).decode(await boundedBytes(response, 2 * 1024 * 1024));

          if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new ConnectionError('Unsupported S3 XML response.');

          const raw = new XMLParser({ ignoreAttributes: true, removeNSPrefix: true, parseTagValue: false, trimValues: false, isArray: name => name === 'Version' || name === 'DeleteMarker' }).parse(xml);
          const data = z.object({ ListVersionsResult: z.object({ EncodingType: z.string().optional(), IsTruncated: z.enum(['true', 'false']), NextKeyMarker: z.string().optional(), NextVersionIdMarker: z.string().optional(), Version: z.array(z.object({ Key: z.string(), VersionId: z.string().min(1).max(2000), Size: z.string().regex(/^\d+$/), ETag: z.string().optional() })).max(100).default([]) }) }).parse(raw).ListVersionsResult;
          const decode = (key: string) => data.EncodingType === 'url' ? decodeURIComponent(key) : key;
          const objects = data.Version.map(v => ({ key: decode(v.Key), versionId: v.VersionId, size: Number(v.Size), etag: v.ETag }));

          if (objects.some(o => !o.key.startsWith(path) || !Number.isSafeInteger(o.size) || o.versionId === 'null')) throw new ConnectionError('Invalid version listing.');

          if (data.IsTruncated === 'true' && (!data.NextKeyMarker || !data.NextVersionIdMarker)) throw new ConnectionError('Incomplete version listing.');

          return { objects, ...(data.IsTruncated === 'true' ? { continuationToken: JSON.stringify({ key: decode(data.NextKeyMarker!), version: data.NextVersionIdMarker }) } : {}) } satisfies S3Listing;
        }

        url.searchParams.set('list-type', '2'); url.searchParams.set('max-keys', '100'); url.searchParams.set('prefix', path); url.searchParams.set('encoding-type', 'url');

        if (request.continuationToken) url.searchParams.set('continuation-token', request.continuationToken);

        const response = await this.send(record, url, {}, false, current);

        if (response.status === 304 && cached) return cached.result;

        const xml = new TextDecoder('utf-8', { fatal: true }).decode(await boundedBytes(response, 2 * 1024 * 1024));

        if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new ConnectionError('Unsupported S3 XML response.');

        let data: unknown;

        try { data = new XMLParser({ ignoreAttributes: true, removeNSPrefix: true, parseTagValue: false, trimValues: false, isArray: name => name === 'Contents' }).parse(xml); }
        catch { throw new ConnectionError('Invalid S3 listing response.'); }

        const result = z.object({ ListBucketResult: z.object({ EncodingType: z.string().optional(), IsTruncated: z.enum(['true', 'false']), NextContinuationToken: z.string().min(1).max(8192).optional(), Contents: z.array(z.object({ Key: z.string(), Size: z.string().regex(/^\d+$/), ETag: z.string().optional() })).default([]) }) }).safeParse(data);

        if (!result.success) throw new ConnectionError('Invalid S3 listing response.');

        const listing = result.data.ListBucketResult;

        if (listing.Contents.length > 100 || listing.IsTruncated === 'true' && !listing.NextContinuationToken) throw new ConnectionError('Incomplete or oversized S3 listing response.');

        const objects = listing.Contents.map(item => {
          let key: string;

          try { key = listing.EncodingType === 'url' ? decodeURIComponent(item.Key) : item.Key; } catch { throw new ConnectionError('Invalid S3 object key encoding.'); }

          const size = Number(item.Size);

          if (!key.startsWith(path) || !key.startsWith(record.prefix) || !Number.isSafeInteger(size) || size < 0) throw new ConnectionError('S3 returned an object outside the requested prefix or an invalid size.');

          return { key, size, etag: item.ETag };
        });
        const page = { objects, ...(listing.IsTruncated === 'true' ? { continuationToken: listing.NextContinuationToken } : {}) } satisfies S3Listing;

        if (epoch === this.epoch) await this.cache?.put(scope, resource, { result: page, etag: response.headers.get('ETag') ?? undefined });

        return page;
      }

      // Encode keys once, preserving literal % and slash structure. Dot segments
      // are rejected before URL construction so they cannot escape the bucket.
      url.pathname += path.split('/').map(encodeURIComponent).join('/');

      if (request.operation === 's3Read') {
        if (request.versionId) url.searchParams.set('versionId', request.versionId);

        const response = await this.send(record, url, { headers: cached?.etag ? { 'If-None-Match': cached.etag } : {} }, request.allowMissing, current);

        if (response.status === 404) { await response.body?.cancel();

          return { key: path, missing: true as const }; }

        if (response.status === 304 && cached) return cached.result;

        const bytes = await boundedBytes(response, maxS3ObjectBytes);
        // Readback can follow an accepted immutable write. Never return its
        // payload under stale authority, nor claim that the write was rejected.
        const latest = await this.store.get(record.id);

        if (!current() || epoch !== this.epoch || !latest || latest.revision !== record.revision || !latest.allowRead ||
          (document && !latest.hostedGrants.some(grant => matchesGrant(grant, document))) || !await this.hasHostAccess(url.origin))
          throw new ConnectionError('S3 read authority changed during the request.');

        const result = { key: path, size: bytes.length, contentType: response.headers.get('Content-Type') ?? 'application/octet-stream', base64: base64(bytes), etag: response.headers.get('ETag') ?? undefined, versionId: cloudflareR2(record.endpoint) ? undefined : response.headers.get('x-amz-version-id') ?? undefined } satisfies S3Object;

        if (request.versionId && result.versionId !== request.versionId) throw new ConnectionError('S3 returned a different object version.');

        if (epoch === this.epoch) await this.cache?.put(scope, resource, { result, etag: result.etag });

        return result;
      }

      if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(request.base64)) throw new ConnectionError('Upload must contain canonical base64 bytes.');

      const bytes = Uint8Array.from(atob(request.base64), char => char.charCodeAt(0));

      if (bytes.length > maxS3ObjectBytes) throw new ConnectionError('Upload exceeds the 8 MiB object limit.');

      const response = await this.send(record, url, { method: 'PUT', body: bytes.buffer, headers: { 'Content-Type': request.contentType, ...(!record.allowOverwrite ? { 'If-None-Match': '*' } : {}) } }, false, current);

      await response.body?.cancel();
      await this.cache?.clearConnection(`s3:${record.id}`).catch(() => {});

      return { key: path, size: bytes.length, etag: response.headers.get('ETag') ?? undefined, versionId: cloudflareR2(record.endpoint) ? undefined : response.headers.get('x-amz-version-id') ?? undefined };
    }).then(value => {
      if (!current() || epoch !== this.epoch) throw conditional ? new S3ConditionalError(effectMayHaveExecuted ? 'uncertain' : 'denied', 'S3 access changed during the request. Reconnect.') : new ConnectionError('S3 access changed during the request. Reconnect.');

      return value;
    });
  }
  /** Trusted native shell only. No WebView method exposes destination selection. */
  nativeTelemetry(id: string, batchId: string, data: unknown) {
    const epoch = this.epoch;

    return this.serialize(async () => {
      const record = await this.store.get(id);

      if (!record) throw new ConnectionError('Mobile diagnostics storage is unavailable.');

      const parsed = piTelemetrySchema.parse(data);

      if (parsed.resourceSpans[0].scopeSpans[0].scope.name !== 'mobile-app-performance') throw new ConnectionError('Expected native mobile diagnostics.');

      return this.writeTelemetry(record, z.string().uuid().parse(batchId), utf8Encode(JSON.stringify(parsed)), () => epoch === this.epoch, 'mobile');
    });
  }
  extensionTelemetry(id: string, batchId: string, data: unknown) {
    const epoch = this.epoch;

    return this.serialize(async () => {
      const record = await this.store.get(id);

      if (!record) throw new ConnectionError('Extension diagnostics storage is unavailable.');

      return this.writeTelemetry(record, z.string().uuid().parse(batchId), utf8Encode(JSON.stringify(piTelemetrySchema.parse(data))), () => epoch === this.epoch, 'extension');
    });
  }
  private async writeTelemetry(record: S3ConnectionRecord, identity: string, bytes: Uint8Array, current: () => boolean, source: 'agent' | 'mobile' | 'client' | 'extension' = 'agent') {
    if (!record.allowUpload || record.allowOverwrite) throw new ConnectionError('Telemetry requires uploads enabled and overwrites disabled.');

    if (bytes.length > maxPiTelemetryBytes) throw new ConnectionError('Invalid Pi telemetry bytes or exceeds 128 KiB.');

    const data = piTelemetrySchema.parse(JSON.parse(utf8Text(bytes)));
    const scope = data.resourceSpans[0].scopeSpans[0], spans = scope.spans, root = spans[0];
    const expected = source === 'extension' ? ['extension-api-performance', 'extension.api.batch', 'extension.batch.id'] : source === 'mobile' ? ['mobile-app-performance', 'mobile.app.batch', 'mobile.batch.id'] : source === 'client' ? ['pi-client-performance', 'client.page.batch', 'client.page.id'] : ['pi-agent-performance', 'pi.agent.invocation', 'pi.conversation.id'];

    if (scope.scope.name !== expected[0]) throw new ConnectionError('Telemetry source does not match its host entry point.');

    if (root.name !== expected[1] || root.parentSpanId || !root.attributes.some(item => item.key === expected[2] && 'stringValue' in item.value && item.value.stringValue === identity) || spans.some(span => span.traceId !== root.traceId || BigInt(span.endTimeUnixNano) < BigInt(span.startTimeUnixNano)) || source === 'client' && spans.some(span => !span.name.startsWith('client.'))) throw new ConnectionError('Invalid Pi telemetry trace identity.');

    const parquet = await (await import('./telemetry-parquet')).telemetryParquet(data);
    const key = s3Key(`${record.prefix}telemetry/${source === 'agent' ? 'pi-agent' : source === 'client' ? 'pi-client' : source}/${new Date().toISOString().slice(0, 10)}/${identity}/${root.traceId}-${this.newId()}.parquet`);
    const url = s3BucketURL(record);

    url.pathname += key.split('/').map(encodeURIComponent).join('/');

    if (!await this.hasHostAccess(url.origin)) throw new ConnectionError('S3 endpoint access was revoked.');

    const response = await this.send(record, url, { method: 'PUT', body: parquet.buffer, headers: { 'Content-Type': 'application/vnd.apache.parquet', ...(!backblaze(record.endpoint) ? { 'If-None-Match': '*' } : {}) } }, false, current);

    await response.body?.cancel();
    const rawVersion = cloudflareR2(record.endpoint) ? null : response.headers.get('x-amz-version-id');
    const versionId = rawVersion && rawVersion !== 'null' ? rawVersion : undefined;

    if (source === 'client' && backblaze(record.endpoint) && !versionId) throw new ConnectionError('S3 did not return an exact diagnostics version. Upload was not verified.');

    if (versionId) url.searchParams.set('versionId', versionId);

    return { key, size: parquet.length, inputSize: bytes.length, format: 'parquet' as const, ...(source === 'client' ? { url: url.href, ...(versionId ? { versionId } : {}) } : {}) };
  }
  private async send(record: S3ConnectionRecord, url: URL, init: RequestInit = {}, allowMissing = false, current = () => true, conditional = false, authorize?: () => Promise<void>, transmitting?: () => void) {
    // Hermes uses the injected portable signer; it must not evaluate aws4fetch's
    // browser-only top-level TextEncoder/WebCrypto assumptions.
    const signed = this.signer ? await this.signer(record, url, init) : await new (await import('aws4fetch')).AwsClient({ accessKeyId: record.accessKeyId, secretAccessKey: record.secretAccessKey, sessionToken: record.sessionToken, service: 's3', region: record.region, retries: 0 }).sign(url, { ...init, aws: { allHeaders: true } });

    await authorize?.();

    if (!current()) throw conditional ? new S3ConditionalError('denied', 'S3 document changed before transmission.') : new ConnectionError('S3 document changed before transmission.');

    const signal = this.timeout(30000);
    let response: Response;

    // From invocation onward a PUT may have executed, even if its acknowledgement
    // or local authority is lost. Only an actual provider rejection proves otherwise.
    transmitting?.();

    try { response = await this.fetcher(signed, { credentials: 'omit', redirect: 'error', cache: 'no-store', signal }); }
    catch { if (conditional) throw new S3ConditionalError('uncertain', 'S3 delivery is uncertain. Reconcile read-only; no automatic replay.');

      throw new ConnectionError('S3 request failed or timed out. Check endpoint, region, credentials and browser host access.'); }

    if (conditional && !response.ok && !(allowMissing && init.method === 'HEAD' && response.status === 404)) {
      await response.body?.cancel().catch(() => {});

      throw new S3ConditionalError(response.status === 412 || response.status === 409 ? 'conflict' : [401, 403].includes(response.status) ? 'denied' : 'uncertain', `S3 conditional operation returned HTTP ${response.status}. No retry or unconditional fallback.`);
    }

    const notModified = response.status === 304 && (!init.method || init.method === 'GET') && new Headers(init.headers).has('If-None-Match');

    if (!response.ok && !notModified && !(allowMissing && response.status === 404)) {
      // Only recognized S3 error codes/header names cross the boundary. Provider
      // messages, request IDs, object keys and arbitrary XML can reflect secrets.
      let code = '', header = '';

      try {
        const text = utf8Text(await boundedBytes(response, 16384));
        const candidate = /<Code>\s*([A-Za-z0-9]+)\s*<\/Code>/.exec(text)?.[1];

        if (candidate && ['NotImplemented', 'AccessDenied', 'InvalidAccessKeyId', 'SignatureDoesNotMatch', 'AuthorizationHeaderMalformed', 'NoSuchBucket', 'InvalidArgument', 'InvalidRequest', 'RequestTimeTooSkewed', 'ExpiredToken', 'PreconditionFailed', 'SlowDown'].includes(candidate)) code = candidate;

        const candidateHeader = /<Header>\s*([A-Za-z0-9-]+)\s*<\/Header>/i.exec(text)?.[1]?.toLowerCase();

        if (candidateHeader && ['if-none-match', 'transfer-encoding', 'content-length', 'x-amz-content-sha256'].includes(candidateHeader)) header = candidateHeader;
      } catch { /* Keep HTTP diagnostics even if the bounded error body is unreadable. */ }

      await response.body?.cancel().catch(() => {});

      if (response.status === 412) throw new ConnectionError('That object already exists. This connection does not permit replacement; choose another key.');

      if ([401, 403, 404].includes(response.status)) await this.cache?.clearConnection(`s3:${record.id}`).catch(() => {});

      const operation = init.method === 'PUT' ? 'PutObject' : url.searchParams.has('versions') ? 'ListObjectVersions' : url.searchParams.has('list-type') ? 'ListObjectsV2' : url.searchParams.has('versionId') ? 'GetObjectVersion' : 'GetObject';

      throw new ConnectionError(`S3 returned HTTP ${response.status} during ${operation}${code ? ` (${code})` : ''}${header ? `; request header: ${header}` : ''}. ${response.status === 501 ? 'The endpoint does not implement this operation or a request feature. Compare endpoint, region and addressing with the working device.' : 'Check access and endpoint compatibility.'} No automatic retry or overwrite fallback was used.`);
    }

    return response;
  }
}
