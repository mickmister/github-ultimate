import { expect, test } from 'vitest';
import { hostedFailureReply } from '../src/hosted-reply';
import { storageReplyError } from '../src/storage-outcome';
import { S3Connections, type S3ConnectionRecord } from '../src/s3-connections';
import { BoardConflict, BoardPoller, BoardStore, BoardWriteUncertain, type BoardBridge } from '../hosted/board-store';

async function fixture(overwrite = true) {
  let record: S3ConnectionRecord = { id: crypto.randomUUID(), revision: crypto.randomUUID(), name: 'Board test', endpoint: 'http://127.0.0.1:9999', bucket: 'boards', prefix: 'allowed/', region: 'auto', addressing: 'path', accessKeyId: 'fixture', secretAccessKey: 'fixture-secret', allowRead: true, allowUpload: true, allowOverwrite: overwrite, hostedGrants: [{ origin: 'https://test.example', subpath: '/board/' }] };
  const objects = new Map<string, { bytes: Uint8Array; etag: string }>(), calls: Request[] = [];
  let denied = false, lost = false, hold: Promise<void> | undefined;
  let override: ((request: Request) => Response | undefined) | undefined;
  const broker = new S3Connections({ all: async () => [structuredClone(record)], get: async () => structuredClone(record), put: async r => { record = r; }, remove: async () => {} }, async input => {
    const request = input as Request;

    calls.push(request); await hold;
    const overridden = override?.(request);

    if (overridden) return overridden;

    if (denied) return new Response(null, { status: 403 });

    const key = decodeURIComponent(new URL(request.url).pathname.slice('/boards/'.length));
    const old = objects.get(key);

    if (request.method === 'PUT') {
      expect(request.headers.has('If-Match') || request.headers.get('If-None-Match') === '*').toBe(true);

      if ((request.headers.get('If-None-Match') === '*' && old) || (request.headers.has('If-Match') && request.headers.get('If-Match') !== old?.etag)) return new Response(null, { status: 412 });

      const bytes = new Uint8Array(await request.arrayBuffer()), etag = `"opaque-${calls.length}-multipart"`;

      objects.set(key, { bytes, etag });

      if (lost && key.endsWith('head.json')) { lost = false;

        throw Error('lost acknowledgement'); }

      return new Response(null, { headers: { ETag: etag } });
    }

    if (!old) return new Response(null, { status: 404 });

    return new Response(request.method === 'HEAD' ? null : old.bytes.slice().buffer, { headers: { ETag: old.etag, 'Content-Length': String(old.bytes.length), 'Content-Type': 'application/json' } });
  });

  const bridge: BoardBridge = async (request, signal) => {
    try { return await broker.handleHosted('https://test.example/board/open', request, () => !signal?.aborted); }
    catch (error) {
      const reply = JSON.parse(JSON.stringify(hostedFailureReply(error, request.operation, true, true)));

      throw storageReplyError(reply.error, reply.storageOutcome, true);
    }
  };

  const boardId = crypto.randomUUID(), connection = { id: record.id, revision: record.revision, prefix: record.prefix };
  const a = new BoardStore(bridge, connection, boardId), b = new BoardStore(bridge, connection, boardId);

  return { a, b, bridge, broker, connection, calls, objects, override: (fn: typeof override) => { override = fn; }, setDenied: () => { denied = true; }, lose: () => { lost = true; }, hold: (p?: Promise<void>) => { hold = p; }, revise: () => { record.revision = crypto.randomUUID(); }, revoke: () => { record.hostedGrants = []; } };
}

const payload = { contexts: [{ objectId: 'screenshot', objectRevision: '1', source: { imageId: 'source', revision: 'immutable-1' }, session: { storageScope: 'logical-storage', sessionId: 'session-a', reference: 'checkpoint-a' } }] };

test('production broker: conditional headers, two writers, immutable readback, local conflict and exact restoration', async () => {
  const f = await fixture();

  expect(await f.a.head()).toEqual({ key: f.a.headKey, missing: true });
  const initial = await f.a.save(payload, null);

  expect(await f.b.load()).toEqual(initial);
  const results = await Promise.allSettled([f.a.save(payload, initial.base), f.b.save({ contexts: [] }, initial.base)]);

  expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
  expect(results.find(r => r.status === 'rejected')).toMatchObject({ reason: expect.any(BoardConflict) });
  const puts = f.calls.filter(c => c.method === 'PUT' && c.url.endsWith('head.json'));

  expect(puts.map(c => [c.headers.get('If-None-Match'), c.headers.get('If-Match')])).toEqual([['*', null], [null, initial.base.etag], [null, initial.base.etag]]);
  expect(payload.contexts[0].source.revision).toBe('immutable-1');
});
test('lost acknowledgement reconciles read-only without replay', async () => {
  const f = await fixture();

  f.lose();
  let uncertain: BoardWriteUncertain | undefined;

  try { await f.a.save(payload, null); } catch (e) { uncertain = e as BoardWriteUncertain; }

  expect(uncertain).toBeInstanceOf(BoardWriteUncertain);
  const puts = f.calls.filter(c => c.method === 'PUT').length;

  expect((await f.a.reconcile(uncertain!.attempt)).status).toBe('published');
  expect(f.calls.filter(c => c.method === 'PUT')).toHaveLength(puts);
});
test('missing versus denied, revised/expired authority and prefix escape fail closed', async () => {
  const f = await fixture();

  await expect(f.bridge({ operation: 's3Head', id: f.connection.id, revision: f.connection.revision, key: '../escape' })).rejects.toThrow();
  await expect(f.bridge({ operation: 's3Head', id: f.connection.id, revision: f.connection.revision, key: 'elsewhere/head' })).rejects.toThrow('prefix');
  f.setDenied(); await expect(f.a.head()).rejects.toMatchObject({ outcome: 'denied' });
  f.revise(); await expect(f.a.head()).rejects.toThrow('configuration changed');
  const g = await fixture();

  g.revoke(); await expect(g.a.head()).rejects.toThrow('not approved');
  expect(g.calls).toHaveLength(0);
});
test('replacement requires overwrite grant; invalid conditions and old hosts have no fallback', async () => {
  const f = await fixture(false), initial = await f.a.save(payload, null);

  await expect(f.a.save(payload, initial.base)).rejects.toThrow();
  expect(f.calls.filter(c => c.method === 'PUT' && c.url.endsWith('head.json'))).toHaveLength(1);
  expect(() => f.broker.handleHosted('https://test.example/board/', { operation: 's3ConditionalUpload', id: f.connection.id, revision: f.connection.revision, key: f.a.headKey, base64: '', condition: { etag: 'bad\r\nheader' } })).toThrow();
  const old = new BoardStore(async () => ({ protocolVersion: 1, capabilities: [] }), f.connection, crypto.randomUUID());

  await expect(old.save(payload, null)).rejects.toThrow('No fallback');
});
test('foreground polls do not overlap; cancellation and scope changes suppress results; dirty local edits never replaced', async () => {
  const f = await fixture();

  await f.a.save(payload, null);
  let release!: () => void;

  f.hold(new Promise<void>(r => { release = r; }));
  const changes: string[] = [], errors: unknown[] = [];
  const poller = new BoardPoller(f.a, () => null, () => true, (_head, disposition) => changes.push(disposition), e => errors.push(e), 5);
  const before = f.calls.length;

  poller.start(); await new Promise(r => setTimeout(r, 20));
  expect(f.calls.length - before).toBe(1);
  poller.stop(); release(); f.hold(); await new Promise(r => setTimeout(r, 20)); expect(changes).toEqual([]);
  poller.start(); await new Promise(r => setTimeout(r, 20)); poller.dispose();
  expect(changes.length).toBeGreaterThan(0); expect(new Set(changes)).toEqual(new Set(['dirty-conflict'])); expect(errors).toEqual([]);
  const count = f.calls.length;

  await new Promise(r => setTimeout(r, 20)); expect(f.calls).toHaveLength(count);
  let active = true;
  const scoped = new BoardStore(f.bridge, f.connection, f.a.boardId, () => active);

  f.hold(new Promise<void>(r => { release = r; })); const pending = scoped.head();

  await new Promise(r => setTimeout(r, 0)); active = false; release();
  await expect(pending).rejects.toThrow('scope');
});
test('malformed HEAD validators and PUT receipts fail uncertain without retries', async () => {
  const f = await fixture();

  f.override(() => new Response(null, { headers: { ETag: 'W/"weak"', 'Content-Length': '0' } }));
  await expect(f.a.head()).rejects.toMatchObject({ outcome: 'uncertain' });
  f.override(() => new Response(null, { headers: { ETag: '"opaque"', 'Content-Length': '-1' } }));
  await expect(f.a.head()).rejects.toMatchObject({ outcome: 'uncertain' });
  f.override(request => request.method === 'PUT' ? new Response(null) : undefined);
  await expect(f.a.save(payload, null)).rejects.toBeInstanceOf(BoardWriteUncertain);
  expect(f.calls.filter(c => c.method === 'PUT')).toHaveLength(1);
});
test('publication rechecks a grant revoked while fetch is pending', async () => {
  const f = await fixture(); let release!: () => void;

  f.hold(new Promise<void>(r => { release = r; }));
  const pending = f.a.head();

  await new Promise(r => setTimeout(r, 10)); f.revoke(); release();
  await expect(pending).rejects.toMatchObject({ outcome: 'denied' });
});
test('production handler reauthorizes after asynchronous work, including native scope loss', async () => {
  const f = await fixture(); let release!: () => void;

  f.hold(new Promise<void>(r => { release = r; }));
  let current = true;
  const pending = f.broker.handleNative({ operation: 's3Head', id: f.connection.id, revision: f.connection.revision, key: f.a.headKey }, () => current);

  await new Promise(r => setTimeout(r, 0)); current = false; release();
  await expect(pending).rejects.toThrow('changed');
});
