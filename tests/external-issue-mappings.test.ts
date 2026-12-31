import { expect, test } from 'vitest';
import { ExternalIssueMappings, MappingS3Adapter, issueKey, workspaceKey, type IssueIdentity, type WorkspaceIdentity } from '../hosted/external-issue-mappings';
import { S3Connections, type S3ConnectionRecord, type S3ConnectionStore } from '../src/s3-connections';
import type { PublicS3Connection } from '../src/s3-protocol';
import { StorageOutcomeError } from '../src/storage-outcome-error';
import { S3ConditionalError } from '../src/connection-errors';

class MemoryStore implements S3ConnectionStore {
  records = new Map<string, S3ConnectionRecord>();
  async all() { return structuredClone([...this.records.values()]); }
  async get(id: string) { return structuredClone(this.records.get(id)); }
  async put(r: S3ConnectionRecord) { this.records.set(r.id, structuredClone(r)); }
  async remove(id: string) { this.records.delete(id); }
}
const issue = (n = 1): IssueIdentity => ({ version: 1, provider: 'verified-provider', authority: 'verified-org', stableID: String(n) });
const ws = (n = 1): WorkspaceIdentity => ({ version: 1, authority: 'verified-storage', repository: 'repo', namespace: `namespace-${n}` });

async function fixture() {
  const store = new MemoryStore();
  let bytes: string | undefined, etag = '"0"', counter = 0, drop = false, allowed = true, corrupt: unknown;
  const requests: Request[] = [];
  let afterSend: (() => Promise<void>) | undefined;
  let badReceipt: unknown;
  const broker = new S3Connections(store, async input => {
    const r = input as Request;

 requests.push(r);
    expect(r.headers.get('Authorization')).toMatch(/^AWS4-HMAC-SHA256 /);

    if (r.method === 'PUT') {
      if ((r.headers.get('If-None-Match') === '*' && bytes !== undefined) || (r.headers.has('If-Match') && r.headers.get('If-Match') !== etag)) return new Response(null, { status: 412 });

      bytes = await r.text(); etag = `"${++counter}"`;
      await afterSend?.();

      return new Response(null, { headers: { ETag: etag } });
    }

    return bytes === undefined ? new Response(null, { status: 404 }) : new Response(bytes, { headers: { ETag: etag } });
  }, async () => allowed);
  const connection = await broker.handle({ operation: 'add', name: 'fixture', endpoint: 'https://fixture.example', region: 'auto', bucket: 'test-bucket', addressing: 'path', prefix: 'owned', accessKeyId: 'EXAMPLE', secretAccessKey: 'fixture-only', allowRead: true, allowUpload: true, allowOverwrite: true }) as PublicS3Connection;
  const url = 'https://browser.example/mapping/';

  await broker.handle({ operation: 'grantOrigin', id: connection.id, origin: 'https://browser.example', subpath: '/mapping/' });

  function client() {
    return new ExternalIssueMappings(new MappingS3Adapter({ supports: () => true, async request(r) {
      if (r.operation === 's3Read' && corrupt !== undefined) return corrupt;

      try {
        const result = await broker.handleHosted(url, r);

        if (drop && r.operation === 's3ConditionalUpload') { drop = false;

 throw new Error('Application acknowledgment discarded (not network fault)'); }

        return r.operation === 's3ConditionalUpload' && badReceipt !== undefined ? badReceipt : result;
      } catch (e) { if (e instanceof S3ConditionalError) throw new StorageOutcomeError(e.outcome, e.message);

 throw e; }
    } }, connection));
  }

  return { client, requests, store, connection, afterSend: (fn: () => Promise<void>) => { afterSend = fn; }, badReceipt: (r: unknown) => { badReceipt = r; }, setDrop: () => { drop = true; }, deny: () => { allowed = false; }, corrupt: (value: unknown) => { corrupt = value; }, raw: () => bytes };
}

test('portable deterministic identities and strict verified input', () => {
  expect(issueKey(issue())).toBe(issueKey({ stableID: '1', authority: 'verified-org', provider: 'verified-provider', version: 1 }));
  expect(workspaceKey(ws())).not.toBe(issueKey(issue()));
  expect(workspaceKey({ ...ws(), namespace: 'ws-demo' })).toMatch(/^[a-f0-9]{64}$/);
  const canonical = { ...ws(), namespace: 'ws-demo' };
  const attachments = [{ canonical, alias: 'ws-random-a' }, { canonical: { ...canonical }, alias: 'ws-random-b' }];

  expect(workspaceKey(attachments[0].canonical)).toBe(workspaceKey(attachments[1].canonical));
  for (const atom of ['', '   ', ' leading', 'trailing ']) expect(() => issueKey({ ...issue(), authority: atom })).toThrow();
  expect(() => issueKey({ ...issue(), stableID: 'e\u0301' })).toThrow();
});

test('same absent/ETag contenders, explicit repair, unlink/relink ABA and immutable handles', async () => {
  const f = await fixture(), a = f.client(), b = f.client();
  const oa = await a.observe(), ob = await b.observe();

  expect(oa.absent).toBe(true);
  expect(a.prepare(oa, 'unlink', issue(), ws())).toBeNull();
  const ia = a.prepare(oa, 'link', issue(), ws())!, ib = b.prepare(ob, 'link', issue(2), ws())!;

  expect(Object.isFrozen(ia)).toBe(true);
  expect(() => a.prepare({ ...oa }, 'link', issue(), ws())).toThrow('Detached');
  expect((await a.execute(ia)).outcome).toBe('applied');
  expect((await b.execute(ib)).outcome).toBe('conflict');
  expect((await b.execute(b.prepare(await b.observe(), 'link', issue(2), ws())!)).outcome).toBe('applied');
  const sameA = await a.observe(), sameB = await b.observe();

  expect(sameA.etag).toBe(sameB.etag);
  const changeA = a.prepare(sameA, 'link', issue(3), ws())!, changeB = b.prepare(sameB, 'link', issue(4), ws())!;

  expect((await a.execute(changeA)).outcome).toBe('applied');
  expect((await b.execute(changeB)).outcome).toBe('conflict');
  await b.execute(b.prepare(await b.observe(), 'link', issue(4), ws())!);
  const before = await a.observe(), old = a.prepare(before, 'unlink', issue(), ws())!;

  await a.execute(old);
  const empty = await a.observe();

  expect(a.forward(empty, [issue()])[0].links).toHaveLength(0);
  await a.execute(a.prepare(empty, 'link', issue(), ws())!);
  expect((await a.execute(old)).outcome).toBe('conflict');
  expect((await a.reconcile(old)).outcome).toBe('unknown');
  expect(a.reverse(await a.observe(), [ws()], 'all').issues).toHaveLength(4);
  expect(a.forward(before, [issue()])[0].links).toHaveLength(1);
  expect(JSON.parse(f.raw()!).records).toHaveLength(4);
});

test('dropped application receipt reconciles read-only, superseded retry cannot resurrect', async () => {
  const f = await fixture(), a = f.client();
  const intent = a.prepare(await a.observe(), 'link', issue(), ws())!;

  f.setDrop(); expect((await a.execute(intent)).outcome).toBe('uncertain');
  const count = f.requests.filter(r => r.method === 'PUT').length;

  expect((await a.reconcile(intent)).outcome).toBe('latest-matching');
  expect(f.requests.filter(r => r.method === 'PUT')).toHaveLength(count);
  await a.execute(a.prepare(await a.observe(), 'unlink', issue(), ws())!);
  expect((await a.reconcile(intent)).outcome).toBe('unknown');
  expect((await a.execute(intent)).outcome).toBe('conflict');
});

test('complete reverse any/all pages and raw selector bounds before dedupe', async () => {
  const f = await fixture(), a = f.client();

  for (let n = 0; n < 57; n++) {
    await a.execute(a.prepare(await a.observe(), 'link', issue(n), ws())!);

    if (n % 2 === 0) await a.execute(a.prepare(await a.observe(), 'link', issue(n), ws(2))!);
  }

  const o = await a.observe();
  const first = a.reverse(o, [ws(), ws(2)], 'any');

  expect(first.issues).toHaveLength(50);
  expect(a.reverse(o, [ws(2), ws()], 'any', 50, first.next).issues).toHaveLength(7);
  const oracle = Array.from({ length: 29 }, (_, n) => issue(n * 2)).sort((a, b) => issueKey(a).localeCompare(issueKey(b)));
  const all: IssueIdentity[] = [];
  let page = a.reverse(o, [ws(), ws(2)], 'all', 5);

  for (;;) {
    all.push(...page.issues.map(r => r.identity));

    if (!page.next) break;

    page = a.reverse(o, [ws(2), ws()], 'all', 5, page.next);
  }

  expect(all).toEqual(oracle);
  expect(() => a.reverse(o, [ws()], 'all', 50, first.next)).toThrow('Detached');
  expect(() => a.reverse(o, [ws(), ws(2)], 'any', 50, { ...first.next! })).toThrow('Detached');
  expect(() => a.forward(o, Array(51).fill(issue()))).toThrow('selector');
  const long = { ...ws(), authority: 'a'.repeat(512), repository: 'b'.repeat(512), namespace: 'c'.repeat(512) };

  expect(() => a.reverse(o, Array(50).fill(long), 'any')).toThrow('selector');
  const result = a.forward(o, [issue(), issue()]);

 expect(result).toHaveLength(1); expect(Object.isFrozen(result[0].links)).toBe(true);
}, 30000);

test('corruption, duplicate/hash/count/byte limits and missing validator fail closed', async () => {
  const f = await fixture(), a = f.client();
  const base = { version: 1, nonce: crypto.randomUUID(), operation: crypto.randomUUID(), records: [{ key: issueKey(issue()), identity: issue(), links: [{ key: workspaceKey(ws()), identity: ws() }] }] };
  const bad: unknown[] = [{ ...base, version: 2 }, { ...base, records: [...base.records, ...base.records] }, { ...base, records: [{ ...base.records[0], key: '0'.repeat(64) }] }, { ...base, records: [{ ...base.records[0], links: Array(65).fill(base.records[0].links[0]) }] }, { ...base, records: Array(2001).fill(base.records[0]) }, { ...base, records: [{ ...base.records[0], links: Array(2).fill(base.records[0].links[0]) }] }];

  for (const data of bad) {
    const raw = JSON.stringify(data);

 f.corrupt({ key: a.adapter.key, size: new TextEncoder().encode(raw).length, base64: btoa(raw), etag: '"ok"', contentType: 'application/json' });
    await expect(a.observe()).rejects.toThrow();
  }

  f.corrupt({ key: a.adapter.key, size: 1048577, base64: '', etag: '"ok"', contentType: 'application/json' }); await expect(a.observe()).rejects.toThrow();
  f.corrupt({ key: a.adapter.key, size: 2, base64: btoa('{}'), contentType: 'application/json' }); await expect(a.observe()).rejects.toThrow();
});

test('post-send grant/config changes never report false applied', async () => {
  for (const change of ['grant', 'config']) {
    const f = await fixture(), a = f.client();
    const intent = a.prepare(await a.observe(), 'link', issue(), ws())!;

    f.afterSend(async () => {
      const record = (await f.store.get(f.connection.id))!;

      if (change === 'grant') record.hostedGrants = [];
      else record.revision = crypto.randomUUID();

      await f.store.put(record);
    });
    expect((await a.execute(intent)).outcome).toBe('uncertain');
    expect(f.raw()).toBe(intent.bytes);
    await expect(a.observe()).rejects.toThrow();
  }
});

test('revocation/config change/unsupported and canceled handles cannot establish fresh state', async () => {
  const f = await fixture(), a = f.client();
  const o = await a.observe(), i = a.prepare(o, 'link', issue(), ws())!;

  f.deny(); await expect(a.observe()).rejects.toThrow(); expect((await a.execute(i)).outcome).toBe('uncertain');
  a.close(); expect(() => a.forward(o, [issue()])).toThrow('closed');
  const g = await fixture(), c = g.client();
  const record = await g.store.get(g.connection.id);

 record!.revision = crypto.randomUUID(); await g.store.put(record!);
  await expect(c.observe()).rejects.toThrow('configuration changed');
  const unsupported = new ExternalIssueMappings(new MappingS3Adapter({ supports: () => false, request: async () => { throw new Error('must not send'); } }, g.connection));

  await expect(unsupported.observe()).rejects.toThrow('Unsupported');
});
