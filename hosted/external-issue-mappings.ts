import { z } from 'zod';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { s3ETag, s3ConditionalReceiptSchema, s3Prefix, type S3HostedRequest } from '../src/s3-protocol';
import { StorageOutcomeError } from '../src/storage-outcome-error';
import { S3ConditionalError } from '../src/connection-errors';

export const mappingLimits = Object.freeze({ bytes: 1048576, issues: 2000, links: 64, selectors: 50, queryBytes: 65536, page: 200 });
const encoder = new TextEncoder();
const text = z.string().min(1).max(512).refine(s => s === s.trim() && s === s.normalize('NFC') && !/[\x00-\x1f\x7f]/.test(s) && !/[\ud800-\udfff]/u.test(s));
const issueSchema = z.object({ version: z.literal(1), provider: text, authority: text, stableID: text }).strict();
const workspaceSchema = z.object({ version: z.literal(1), authority: text, repository: text, namespace: text }).strict();

export type IssueIdentity = z.infer<typeof issueSchema>;
export type WorkspaceIdentity = z.infer<typeof workspaceSchema>;
const digest = (s: string) => bytesToHex(sha256(encoder.encode(s)));

export function issueKey(input: IssueIdentity): string { const i = issueSchema.parse(input);

 return digest(JSON.stringify(['issue', 1, i.provider, i.authority, i.stableID])); }

export function workspaceKey(input: WorkspaceIdentity): string { const w = workspaceSchema.parse(input);

 return digest(JSON.stringify(['workspace', 1, w.authority, w.repository, w.namespace])); }

const hash = z.string().regex(/^[a-f0-9]{64}$/);
const linkSchema = z.object({ key: hash, identity: workspaceSchema }).strict();
const recordSchema = z.object({ key: hash, identity: issueSchema, links: z.array(linkSchema).max(64) }).strict();
const snapshotSchema = z.object({ version: z.literal(1), nonce: z.string().uuid(), operation: z.string().uuid(), records: z.array(recordSchema).max(2000) }).strict();

type Snapshot = z.infer<typeof snapshotSchema>;

function validate(raw: string): Snapshot {
  if (encoder.encode(raw).length > mappingLimits.bytes) throw new Error('Mapping dataset exceeds 1 MiB.');

  const s = snapshotSchema.parse(JSON.parse(raw));
  const issues = new Set<string>();

  for (const r of s.records) {
    if (r.key !== issueKey(r.identity) || issues.has(r.key)) throw new Error('Duplicate or inconsistent issue identity.');

    issues.add(r.key);
    const links = new Set<string>();

    for (const l of r.links) {
      if (l.key !== workspaceKey(l.identity) || links.has(l.key)) throw new Error('Duplicate or inconsistent workspace identity.');

      links.add(l.key);
    }
  }

  return s;
}

function frozen<T>(value: T): T {
  if (value && typeof value === 'object') { Object.values(value).forEach(frozen); Object.freeze(value); }

  return value;
}

function selectors<T>(values: readonly T[], schema: z.ZodType<T>): T[] {
  if (!Array.isArray(values) || values.length < 1 || values.length > 50 || encoder.encode(JSON.stringify(values)).length > 65536) throw new Error('Mapping selector limit.');

  return values.map(v => schema.parse(v));
}

export type MappingBridge = { supports(operation: string): boolean; request(request: S3HostedRequest): Promise<unknown> };
/** Uses the existing privileged bridge only. No credentials, upload fallback or cache-only reads. */
export class MappingS3Adapter {
  readonly key: string;
  readonly #scope: { id: string; revision: string };
  readonly bridge: MappingBridge;
  constructor(bridge: MappingBridge, scope: { id: string; revision: string; prefix: string }) {
    this.bridge = Object.freeze({ supports: bridge.supports.bind(bridge), request: bridge.request.bind(bridge) });
    this.#scope = Object.freeze({ id: z.string().uuid().parse(scope.id), revision: z.string().uuid().parse(scope.revision) });
    this.key = s3Prefix(scope.prefix) + 'external-issue-mappings/v1/snapshot.json';
    Object.freeze(this);
  }
  async check() {
    if (!['s3Capabilities', 's3Read', 's3ConditionalUpload'].every(op => this.bridge.supports(op))) throw new Error('Unsupported mapping bridge.');

    const c = z.object({ protocolVersion: z.literal(1), capabilities: z.array(z.string()) }).parse(await this.bridge.request({ operation: 's3Capabilities' }));

    if (!['s3AllowMissing', 's3ConditionalUpload', 's3ConditionalOutcomesV1'].every(capa => c.capabilities.includes(capa))) throw new Error('Unsupported conditional mapping protocol.');
  }
  async read(): Promise<{ raw: string; etag: string; payloadDigest: string } | null> {
    await this.check();
    const result = await this.bridge.request({ operation: 's3Read', ...this.#scope, key: this.key, allowMissing: true });
    const absent = z.object({ key: z.literal(this.key), missing: z.literal(true) }).strict().safeParse(result);

    if (absent.success) return null;

    const r = z.object({ key: z.literal(this.key), size: z.number().int().min(0).max(mappingLimits.bytes), etag: s3ETag, base64: z.string().max(Math.ceil(mappingLimits.bytes / 3) * 4), contentType: z.string(), versionId: z.string().optional() }).strict().parse(result);

    if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(r.base64)) throw new Error('Invalid base64.');

    const bytes = Uint8Array.from(atob(r.base64), c => c.charCodeAt(0));

    if (bytes.length !== r.size) throw new Error('Mapping byte length mismatch.');

    return { raw: new TextDecoder('utf-8', { fatal: true }).decode(bytes), etag: r.etag, payloadDigest: bytesToHex(sha256(bytes)) };
  }
  async write(raw: string, expected: string | null) {
    await this.check();
    const bytes = encoder.encode(raw);

    if (bytes.length > mappingLimits.bytes) throw new Error('Mapping byte limit.');

    let binary = '';

    for (const byte of bytes) binary += String.fromCharCode(byte);
    // Opaque media avoids transparent JSON compression weakening GET validators on
    // the qualified endpoint. Never set forbidden Accept-Encoding or repair ETags.
    const receipt = s3ConditionalReceiptSchema.parse(await this.bridge.request({ operation: 's3ConditionalUpload', ...this.#scope, key: this.key, condition: expected === null ? { absent: true } : { etag: expected }, base64: btoa(binary), contentType: 'application/octet-stream' }));

    if (receipt.key !== this.key || receipt.size !== bytes.length) throw new Error('Bad mapping receipt.');

    return receipt.etag;
  }
}
export type Observation = Readonly<{ absent: boolean; etag: string | null }>;
export type PreparedIntent = Readonly<{ operation: string; digest: string; nonce: string; expected: string | null; bytes: string }>;
export type Cursor = Readonly<{ offset: number }>;
type Observed = { snapshot: Snapshot | null; payloadDigest: string | null; etag: string | null; forward: Map<string, Snapshot['records'][number]>; reverse: Map<string, Set<string>> };
/** Handles are instance-bound, immutable, weakly held and invalidated by close(). */
export class ExternalIssueMappings {
  #observations = new WeakMap<Observation, Observed>();
  #intents = new WeakSet<PreparedIntent>();
  #cursors = new WeakMap<Cursor, { observation: Observation; query: string }>();
  #closed = false;
  constructor(readonly adapter: MappingS3Adapter) { Object.freeze(this); }
  close() { this.#closed = true; }
  #active() { if (this.#closed) throw new Error('Mapping store canceled or closed.'); }
  #get(o: Observation) { this.#active(); const s = this.#observations.get(o);

 if (!s) throw new Error('Detached observation.');

 return s; }
  async observe(): Promise<Observation> {
    this.#active(); const read = await this.adapter.read();

 this.#active();
    const snapshot = read ? frozen(validate(read.raw)) : null;
    const o = Object.freeze({ absent: !read, etag: read?.etag ?? null });

    const forward = new Map<string, Snapshot['records'][number]>(), reverse = new Map<string, Set<string>>();

    for (const record of snapshot?.records ?? []) {
      forward.set(record.key, record);

      for (const link of record.links) {
        const posting = reverse.get(link.key) ?? new Set<string>();

        posting.add(record.key);
        reverse.set(link.key, posting);
      }
    }

    this.#observations.set(o, { snapshot, payloadDigest: read?.payloadDigest ?? null, etag: o.etag, forward, reverse });

 return o;
  }
  forward(o: Observation, issues: readonly IssueIdentity[]) {
    const query = selectors(issues, issueSchema), s = this.#get(o);
    const records = s.forward;

    return frozen([...new Map(query.map(i => [issueKey(i), i])).entries()].map(([key, identity]) => ({ key, identity, links: structuredClone(records.get(key)?.links ?? []) })));
  }
  reverse(o: Observation, workspaces: readonly WorkspaceIdentity[], mode: 'any' | 'all', pageSize = 50, cursor?: Cursor) {
    const ws = selectors(workspaces, workspaceSchema), s = this.#get(o);

    if (!['any', 'all'].includes(mode) || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 200) throw new Error('Invalid reverse query.');

    const keys = [...new Set(ws.map(workspaceKey))].sort(), query = JSON.stringify([mode, keys, pageSize]);
    let offset = 0;

    if (cursor) { const c = this.#cursors.get(cursor);

 if (!c || c.observation !== o || c.query !== query) throw new Error('Detached cursor.');

 offset = cursor.offset; }

    const candidates = new Set<string>();

    for (const key of keys) for (const issue of s.reverse.get(key) ?? []) candidates.add(issue);
    const selected = [...candidates].filter(issue => mode === 'any' || keys.every(key => s.reverse.get(key)?.has(issue))).sort();
    const rows = selected.map(key => s.forward.get(key)!);
    const next = offset + pageSize < rows.length ? Object.freeze({ offset: offset + pageSize }) : undefined;

    if (next) this.#cursors.set(next, { observation: o, query });

    return frozen({ issues: structuredClone(rows.slice(offset, offset + pageSize)), next });
  }
  prepare(o: Observation, action: 'link' | 'unlink', issue: IssueIdentity, workspace: WorkspaceIdentity): PreparedIntent | null {
    const s = this.#get(o), i = issueSchema.parse(issue), w = workspaceSchema.parse(workspace);

    if (action !== 'link' && action !== 'unlink') throw new Error('Invalid mapping action.');

    const ik = issueKey(i), wk = workspaceKey(w), snapshot = structuredClone(s.snapshot) ?? { version: 1 as const, nonce: crypto.randomUUID(), operation: crypto.randomUUID(), records: [] };
    let r = snapshot.records.find(r => r.key === ik);
    const has = r?.links.some(l => l.key === wk) ?? false;

    if (has === (action === 'link')) return null; // Observed no-op, not an applied write.

    if (!r) { r = { key: ik, identity: i, links: [] }; snapshot.records.push(r); }

    r.links = action === 'link' ? [...r.links, { key: wk, identity: w }] : r.links.filter(l => l.key !== wk);
    r.links.sort((a, b) => a.key < b.key ? -1 : 1); snapshot.records.sort((a, b) => a.key < b.key ? -1 : 1);
    snapshot.nonce = crypto.randomUUID(); snapshot.operation = crypto.randomUUID();
    const bytes = JSON.stringify(snapshot);

 validate(bytes);
    const intent = frozen({ operation: snapshot.operation, nonce: snapshot.nonce, digest: digest(bytes), expected: s.etag, bytes });

    this.#intents.add(intent);

 return intent;
  }
  #intent(intent: PreparedIntent) { this.#active();

 if (!this.#intents.has(intent)) throw new Error('Detached intent.'); }
  async execute(intent: PreparedIntent): Promise<{ outcome: 'applied'; etag: string } | { outcome: 'conflict' | 'denied' | 'uncertain' }> {
    this.#intent(intent);

    try { const etag = await this.adapter.write(intent.bytes, intent.expected);

 this.#active();

 return { outcome: 'applied', etag }; }
    catch (e) { return { outcome: e instanceof StorageOutcomeError || e instanceof S3ConditionalError ? (e.outcome === 'denied' ? 'uncertain' : e.outcome) : 'uncertain' }; }
  }
  async reconcile(intent: PreparedIntent) {
    this.#intent(intent); const observation = await this.observe(), s = this.#get(observation);
    const matches = s.snapshot?.operation === intent.operation && s.snapshot.nonce === intent.nonce && s.payloadDigest === intent.digest;

    return { outcome: matches ? 'latest-matching' as const : 'unknown' as const, observation };
  }
}
