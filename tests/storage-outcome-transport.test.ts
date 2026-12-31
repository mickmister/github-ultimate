import { afterEach, expect, test, vi } from 'vitest';
import { bridgeRequest } from '../hosted/client';
import { BoardConflict, BoardStore, BoardWriteUncertain } from '../hosted/board-store';
import { S3Connections, type S3ConnectionRecord } from '../src/s3-connections';
import { hostedFailureReply } from '../src/hosted-reply';
import { MobileClient } from '../src/mobile-client';
import { MobileFixtureBroker } from '../src/mobile-protocol';
import { MobilePi } from '../src/mobile-pi';
import { InferenceConnections } from '../src/inference-connections';
import { mobilePiRequest } from '../src/mobile-pi-client';
import { storageOutcomeCapability, storageReplyError } from '../src/storage-outcome';

class Page extends EventTarget {
  top = this;
  isSecureContext = true;
  alohakNative?: Window['alohakNative'];
  postMessage(data: unknown) {
    const event = new Event('message');

    Object.assign(event, { data, source: this, origin: 'https://test.example' });
    this.dispatchEvent(event);
  }
}
afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });

async function setup(transport: 'extension' | 'mobile') {
  const page = new Page();

  vi.stubGlobal('window', page);
  vi.stubGlobal('location', { href: 'https://test.example/board/open', origin: 'https://test.example' });
  vi.stubGlobal('navigator', { userAgent: 'test' });
  const record: S3ConnectionRecord = { id: crypto.randomUUID(), revision: crypto.randomUUID(), name: 'test', endpoint: 'http://127.0.0.1:9999', bucket: 'boards', prefix: 'allowed/', region: 'auto', addressing: 'path', accessKeyId: 'fixture', secretAccessKey: 'fixture', allowRead: true, allowUpload: true, allowOverwrite: true, hostedGrants: [{ origin: 'https://test.example', subpath: '/board/' }] };
  const objects = new Map<string, { bytes: ArrayBuffer; etag: string }>();
  let mode: 'normal' | 'conflict' | 'denied' | 'lost' = 'normal';
  let puts = 0;
  let active = true;
  let boardActive = true;
  let onPut: ((key: string) => void) | undefined;
  let onSign: (() => void) | undefined;
  let onRead: (() => void) | undefined;
  let settingsChange: Promise<unknown> | undefined;
  const originalRevision = record.revision;
  const originalGrants = [...record.hostedGrants];
  let capabilities: string[] | undefined;
  let metadata: unknown = undefined;
  let strip = false;
  const s3 = new S3Connections({ all: async () => [structuredClone(record)], get: async () => structuredClone(record), put: async value => { Object.assign(record, structuredClone(value)); }, remove: async () => {} }, async input => {
    const request = input as Request, key = new URL(request.url).pathname, old = objects.get(key);

    if (request.method === 'PUT') {
      puts++;

      if (key.endsWith('head.json') && mode === 'conflict') return new Response(null, { status: 412 });

      if (key.endsWith('head.json') && mode === 'denied') return new Response(null, { status: 403 });

      const bytes = await request.arrayBuffer(), etag = `"opaque-${puts}"`;

      objects.set(key, { bytes, etag });
      onPut?.(key);

      if (key.endsWith('head.json') && mode === 'lost') throw Error('ack lost');

      return new Response(null, { headers: { ETag: etag } });
    }

    if (request.method === 'GET') onRead?.();

    if (mode === 'denied' && request.method === 'HEAD') return new Response(null, { status: 403 });

    if (!old) return new Response(null, { status: 404 });

    return new Response(request.method === 'HEAD' ? null : old.bytes, { headers: { ETag: old.etag, 'Content-Length': String(old.bytes.byteLength), 'Content-Type': 'application/json' } });
  }, async () => true, undefined, undefined, async (_record, url, init) => {
    onSign?.();

    return new Request(url, init);
  });
  // Override discovery only to emulate a pre-outcome host; effects still use the real broker.
  const handle = s3.handleHosted.bind(s3);

  vi.spyOn(s3, 'handleHosted').mockImplementation((url, request, current) => (request as { operation: string }).operation === 's3Capabilities' && capabilities ? Promise.resolve({ protocolVersion: 1, capabilities }) : handle(url, request, () => active && (current?.() ?? true)));

  const alter = (reply: any) => {
    const copy = JSON.parse(JSON.stringify(reply));
    const error = transport === 'mobile' ? copy.error : copy;

    if (error && (transport === 'mobile' || copy.ok === false)) {
      if (strip) delete error.storageOutcome;
      else if (metadata !== undefined) error.storageOutcome = metadata;
    }

    return copy;
  };

  let client: MobileClient | undefined;
  let pi: MobilePi | undefined;

  if (transport === 'extension') {
    vi.stubGlobal('chrome', { storage: { local: {} }, runtime: { sendMessage: async ({ request }: any) => {
      try { return { ok: true, result: await s3.handleHosted(location.href, request) }; }
      catch (error) { return alter(hostedFailureReply(error, request.operation, true, true)); }
    } } });
    // Actual injected relay forwards the serialized reply without dropping metadata.
    await import('../src/hosted-content');
  } else {
    pi = new MobilePi(s3, { cancelActive() {} } as InferenceConnections);
    const broker = new MobileFixtureBroker(undefined, undefined, undefined, pi);
    const context = { documentId: 'document', documentURL: location.href, isMainFrame: true };

    broker.activate(context);
    page.alohakNative = { protocolVersion: 1, documentId: context.documentId, postMessage: raw => {
      void broker.handleAsync(context, raw).then(reply => {
        const event = new Event('alohak-native-message');

        Object.assign(event, { detail: JSON.stringify(alter(reply)) });
        page.dispatchEvent(event);
      });
    } };
    client = new MobileClient(page as unknown as Window);
  }

  const send = (request: any) => transport === 'extension' ? bridgeRequest(request, 1000) : mobilePiRequest(client!, request, 1000);
  const board = new BoardStore(send, { ...record }, crypto.randomUUID(), () => boardActive);

  const change = (kind: 'grant' | 'revision' | 'current' | 'epoch' | 'suspend') => {
    if (kind === 'grant') record.hostedGrants = [];

    if (kind === 'revision') record.revision = crypto.randomUUID();

    if (kind === 'current') active = false;

    if (kind === 'suspend') boardActive = false;

    if (kind === 'epoch') settingsChange = s3.handle({ operation: 'revokeOrigin', id: record.id, origin: 'https://test.example', subpath: '/board/' });
  };

  return { board, send, record, objects,
    duringPut: (stage: 'revision' | 'head', kind: Parameters<typeof change>[0]) => { onPut = key => { if (key.endsWith('head.json') === (stage === 'head')) change(kind); }; },
    beforeSend: () => { onSign = () => { record.hostedGrants = []; }; },
    duringReadback: () => { onRead = () => { record.hostedGrants = []; }; },
    restore: async () => { await settingsChange; onPut = undefined; onSign = undefined; onRead = undefined; active = true; boardActive = true; record.revision = originalRevision; record.hostedGrants = [...originalGrants]; },
    setMode: (value: typeof mode) => { mode = value; }, old: () => { capabilities = ['s3Head', 's3ConditionalUpload']; }, strip: () => { strip = true; }, invalid: (value: unknown) => { metadata = value; }, puts: () => puts, close: () => { client?.close(); pi?.clear(); } };
}

for (const transport of ['extension', 'mobile'] as const) {
  test(`${transport}: actual serialization, forwarding and client reconstruction preserve conflict/denied/lost-ack`, async () => {
    const f = await setup(transport);

    try {
      f.setMode('conflict');
      await expect(f.board.save({ contexts: [] }, null)).rejects.toBeInstanceOf(BoardConflict);
      f.setMode('denied');
      await expect(f.board.save({ contexts: [] }, null)).rejects.toMatchObject({ outcome: 'denied' });
      await expect(f.board.head()).rejects.toMatchObject({ outcome: 'denied' });
      f.setMode('lost');
      let uncertain: BoardWriteUncertain | undefined;

      try { await f.board.save({ contexts: [] }, null); } catch (error) { uncertain = error as BoardWriteUncertain; }

      expect(uncertain).toBeInstanceOf(BoardWriteUncertain);
      const before = f.puts();

      f.setMode('normal');
      expect((await f.board.reconcile(uncertain!.attempt)).status).toBe('published');
      expect(f.puts()).toBe(before);
    } finally { f.close(); }
  });
  test.each((['revision', 'head'] as const).flatMap(stage => (['grant', 'revision', 'current', 'epoch', 'suspend'] as const).map(kind => ({ stage, kind }))))(`${transport}: $stage publication stays uncertain after $kind loss`, async ({ stage, kind }) => {
      const f = await setup(transport);

      try {
        f.duringPut(stage, kind);
        let failure: unknown;

        try { await f.board.save({ contexts: [] }, null); } catch (error) { failure = error; }

        expect(failure).toBeInstanceOf(BoardWriteUncertain);
        const attempt = (failure as BoardWriteUncertain).attempt;

        expect(attempt.revisionKey).toContain(attempt.revisionId);
        const head = JSON.parse(atob(attempt.headBase64));

        expect(head.revisionId).toBe(attempt.revisionId);
        expect(head.revisionKey).toBe(attempt.revisionKey);
        expect(f.puts()).toBe(stage === 'head' ? 2 : 1);
        expect([...f.objects.keys()].some(key => key.endsWith('head.json'))).toBe(stage === 'head');
        await expect(f.board.reconcile(attempt)).rejects.toThrow();
        const before = f.puts();

        await f.restore();
        expect((await f.board.reconcile(attempt)).status).toBe(stage === 'head' ? 'published' : 'not-current');
        expect(f.puts()).toBe(before);
      } finally { f.close(); }
  });
  test(`${transport}: accepted If-Match head replacement with revoked grant reconciles only after restoration`, async () => {
    const f = await setup(transport);

    try {
      const initial = await f.board.save({ contexts: [] }, null);

      f.duringPut('head', 'grant');
      let failure: unknown;

      try { await f.board.save({ contexts: [{ objectId: 'new', objectRevision: 'v2' }] }, initial.base); } catch (error) { failure = error; }

      expect(failure).toBeInstanceOf(BoardWriteUncertain);
      expect((failure as BoardWriteUncertain).attempt.base).toEqual(initial.base);
      await expect(f.board.reconcile((failure as BoardWriteUncertain).attempt)).rejects.toThrow();
      await f.restore();
      const result = await f.board.reconcile((failure as BoardWriteUncertain).attempt);

      expect(result.status).toBe('published');
      expect(result.snapshot && 'contexts' in result.snapshot.payload && result.snapshot.payload.contexts[0]?.objectId).toBe('new');
      expect(f.puts()).toBe(4);
    } finally { f.close(); }
  });
  test(`${transport}: authority loss during immutable readback retains attempt without head PUT`, async () => {
    const f = await setup(transport);

    try {
      f.duringReadback();
      let failure: unknown;

      try { await f.board.save({ contexts: [] }, null); } catch (error) { failure = error; }

      expect(failure).toBeInstanceOf(BoardWriteUncertain);
      expect(f.puts()).toBe(1);
      await expect(f.board.reconcile((failure as BoardWriteUncertain).attempt)).rejects.toThrow();
      await f.restore();
      expect((await f.board.reconcile((failure as BoardWriteUncertain).attempt)).status).toBe('not-current');
      expect(f.puts()).toBe(1);
    } finally { f.close(); }
  });
  test(`${transport}: signing-time denial sends zero PUT; unchanged writes succeed`, async () => {
    const f = await setup(transport);

    try {
      f.beforeSend();
      await expect(f.board.save({ contexts: [] }, null)).rejects.toMatchObject({ outcome: 'denied' });
      expect(f.puts()).toBe(0);
      await f.restore();
      const snapshot = await f.board.save({ contexts: [] }, null);

      expect(snapshot.payload).toEqual({ contexts: [] });
      expect((await f.board.load())?.base).toEqual(snapshot.base);
      expect(f.puts()).toBe(2);
    } finally { f.close(); }
  });
  test(`${transport}: old host blocks effects before first PUT`, async () => {
    const f = await setup(transport);

    try { f.old(); await expect(f.board.save({ contexts: [] }, null)).rejects.toThrow('No fallback'); expect(f.puts()).toBe(0); }
    finally { f.close(); }
  });
  test.each([undefined, { version: 2, outcome: 'conflict' }, { version: 1, outcome: 'other' }, { version: 1, outcome: 'denied', extra: true }, 'conflict'])(`${transport}: absent/invalid metadata %j cannot assert certainty or replay`, async value => {
    const f = await setup(transport);

    try {
      if (value === undefined) f.strip(); else f.invalid(value);

      f.setMode('conflict');
      await expect(f.board.save({ contexts: [] }, null)).rejects.toBeInstanceOf(BoardWriteUncertain);
      expect(f.puts()).toBe(2);
    } finally { f.close(); }
  });
}

test('unrelated errors cannot carry storage certainty; metadata must be exact', () => {
  expect(storageReplyError('legacy', { version: 1, outcome: 'denied' }, false)).not.toHaveProperty('outcome');
  expect(hostedFailureReply(Object.assign(Error('private'), { outcome: 'denied' }), 's3Head', false, true)).toEqual({ ok: false, error: expect.not.stringContaining('private') });
  expect(storageOutcomeCapability).toBe('s3ConditionalOutcomesV1');
});
