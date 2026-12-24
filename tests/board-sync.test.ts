import { expect, test } from 'vitest';
import { BoardSync } from '../ui/src/review-pilot/board-sync';
import { BoardWriteUncertain, BoardStore } from '../hosted/board-store';
import { emptyNotes, serializeDraft } from '../src/pilot-scene';
import { boardDocumentSchema } from '../src/board-document';

const document = () => boardDocumentSchema.parse({ version: 2, scene: serializeDraft({ version: 1, board: 'controlled-review-pilot', notes: emptyNotes(), elements: [], files: {}, camera: { scrollX: 0, scrollY: 0, zoom: 1 } }), chatStorage: 'logical-chat', sourceStorage: 'logical-board', sources: [], draft: { text: 'unsent', contexts: [], destination: { kind: 'new', creationId: 'retained' }, revision: 2 }, creations: [], links: [] });

function fixture() {
  let snapshot: any = null, pending: (() => Promise<void>) | undefined, uncertain: any;
  const calls: string[] = [];
  const store = { async head() { return { missing: true, key: 'head' }; }, async load() { calls.push('load'); await pending?.();

      return snapshot; }, async save(payload: unknown) { calls.push('save'); await pending?.();

      if (uncertain) throw uncertain;

      return { payload, base: { etag: '"saved"', revision: 'revision' } }; }, async reconcile() { calls.push('reconcile');

      return { status: 'published' }; }, dispose() {} } as unknown as BoardStore;
  const owner = new BoardSync(store, () => {});

  return { owner, calls, snapshot(value: unknown) { snapshot = value; }, hold(value?: () => Promise<void>) { pending = value; }, uncertain(value: unknown) { uncertain = value; } };
}

test('full board schema rejects portable device authority and invalid scene is effect-free', async () => {
  const f = fixture();

  await f.owner.load();
  expect(() => boardDocumentSchema.parse({ ...document(), deviceScope: 'stale-authority' })).toThrow();
  await expect(f.owner.save({ ...document(), scene: '{}' })).rejects.toThrow();
  expect(f.calls).toEqual(['load']); f.owner.dispose();
});
test('older captured save cannot clear newer local edits; deliberate load fences concurrent edits and suspend', async () => {
  const f = fixture();

  await f.owner.load(); let release!: () => void;

  f.hold(() => new Promise<void>(resolve => { release = resolve; }));
  const save = f.owner.save(document());

  f.owner.edited(); release(); await save;
  expect(f.owner.dirty).toBe(true); expect(f.owner.status).toContain('newer');
  const load = f.owner.load();

  f.owner.edited(); release(); await expect(load).rejects.toThrow('Local edits');
  expect(f.owner.blocked).toBe(true);
  const stale = f.owner.load();

  f.owner.suspend(); release(); await expect(stale).rejects.toThrow('lifecycle');
  f.owner.dispose();
});
test('uncertain save reconciles read-only and locks replay; legacy payload never becomes overwrite authority', async () => {
  const f = fixture();

  await f.owner.load();
  f.uncertain(new BoardWriteUncertain({} as never));
  await expect(f.owner.save(document())).rejects.toBeInstanceOf(BoardWriteUncertain);
  await expect(f.owner.save(document())).rejects.toThrow('Inspect');
  await f.owner.reconcile(); expect(f.calls).toEqual(['load', 'save', 'reconcile']); expect(f.owner.blocked).toBe(true);
  f.snapshot({ payload: { contexts: [] }, base: {} }); await expect(f.owner.load()).rejects.toThrow('Legacy');
  f.owner.dispose();
});

test('actual BoardStore published head + remount BEFORE acknowledgement blocks current owner and publishes late exact attempt', async () => {
  const { storageOutcomeCapability } = await import('../src/storage-outcome-contract');
  const objects = new Map<string, any>(), started = deferred(), release = deferred();
  const calls: string[] = [];

  const bridge = async (request: any) => {
    calls.push(request.operation);

    if (request.operation === 's3Capabilities') return { protocolVersion: 1, capabilities: ['s3Head', 's3ConditionalUpload', storageOutcomeCapability] };

    if (request.operation === 's3Head') return objects.has(request.key) ? { key: request.key, etag: objects.get(request.key).etag, size: objects.get(request.key).size } : { key: request.key, missing: true };

    if (request.operation === 's3Read') return objects.get(request.key);

    const value = { key: request.key, base64: request.base64, size: atob(request.base64).length, etag: '"published"', contentType: 'application/json' };

    objects.set(request.key, value);

    if (request.key.endsWith('/head.json')) { started.resolve(); await release.promise; }

    return { key: value.key, size: value.size, etag: value.etag };
  };

  const boardId = crypto.randomUUID(), key = JSON.stringify([boardId, 'logical-board']);
  const make = () => new BoardStore(bridge, { id: 'selected', revision: '1', prefix: 'fixture/' }, boardId);
  const store = make(), owner = new BoardSync(store, () => {}, key);

  await owner.load();
  const saving = owner.save(document());

  await started.promise; owner.dispose();
  let notifications = 0;
  const remounted = new BoardSync(make(), () => { notifications++; }, key);
  const otherBoard = new BoardSync(make(), () => {}, JSON.stringify([crypto.randomUUID(), 'logical-board']));

  await expect(remounted.load()).rejects.toThrow('captured write');
  await expect(remounted.save(document())).rejects.toThrow('Inspect');
  await expect(remounted.reconcile()).rejects.toThrow('acknowledgement');
  expect(remounted.uncertain).toBeUndefined(); release.resolve();
  await expect(saving).rejects.toBeInstanceOf(BoardWriteUncertain);
  expect(objects.has(store.headKey)).toBe(true); expect(owner.base).toBeNull(); expect(owner.uncertain).toBeDefined();
  expect(remounted.uncertain).toBe(owner.uncertain); expect(notifications).toBeGreaterThan(0);
  expect(otherBoard.uncertain).toBeUndefined();
  await expect(remounted.load()).rejects.toThrow('captured write');
  const other = new BoardSync(make(), () => {}, key + 'different-authority');

  expect(other.uncertain).toBeUndefined();
  const writes = calls.filter(value => value === 's3ConditionalUpload').length;

  await remounted.reconcile(); expect(remounted.status).toContain('published');
  expect(calls.filter(value => value === 's3ConditionalUpload')).toHaveLength(writes);
  remounted.dispose(); other.dispose(); otherBoard.dispose();
});

function deferred() { let resolve!: () => void; const promise = new Promise<void>(r => { resolve = r; });

  return { promise, resolve }; }

test('production preparation fences typing during catalog, overlap, failed application and lifecycle', async () => {
  const { prepareRestoration } = await import('../ui/src/review-pilot/restoration');
  const f = fixture(); const doc = document();

  f.snapshot({ payload: doc, base: { etag: 'remote', revision: 'r' } });
  const catalog = deferred(); let text = 'local', commits = 0;
  const prepare = (value: typeof doc, guard: () => void) => prepareRestoration(value, guard, { refresh: () => catalog.promise, openCanonical: async () => {} }, () => { text = value.draft.text; commits++; });
  const first = f.owner.load(prepare);

  await Promise.resolve(); await Promise.resolve();
  expect(f.owner.blocked).toBe(true); await expect(f.owner.save(doc)).rejects.toThrow('Inspect');
  text = 'typed during catalog'; f.owner.edited(); catalog.resolve(); await expect(first).rejects.toThrow('Local edits');
  expect(text).toBe('typed during catalog'); expect(f.owner.base).toBeNull(); expect(commits).toBe(0);
  const hold = deferred();
  const old = f.owner.load((value, guard) => prepareRestoration(value, guard, { refresh: () => hold.promise, openCanonical: async () => {} }, () => { commits++; }));

  await Promise.resolve(); await Promise.resolve();
  await f.owner.load(async () => () => { text = 'newest'; commits++; });
  hold.resolve(); await expect(old).rejects.toThrow('superseded'); expect(text).toBe('newest'); expect(commits).toBe(1);
  const base = f.owner.base;

  await expect(f.owner.load(async () => { throw Error('catalog failed'); })).rejects.toThrow('catalog failed');
  expect(f.owner.blocked).toBe(true); expect(f.owner.base).toBe(base);
  const lifecycle = deferred(); const stale = f.owner.load((value, guard) => prepareRestoration(value, guard, { refresh: () => lifecycle.promise, openCanonical: async () => {} }, () => { commits++; }));

  await Promise.resolve(); await Promise.resolve(); f.owner.suspend(); lifecycle.resolve(); await expect(stale).rejects.toThrow('lifecycle'); expect(commits).toBe(1); f.owner.dispose();
});
test('mounted scene acknowledgement is part of the production transaction, not an early clean head', async () => {
  const { prepareRestoration } = await import('../ui/src/review-pilot/restoration');
  const f = fixture(), scene = deferred(); let committed = false;

  f.snapshot({ payload: document(), base: { etag: 'remote', revision: 'r' } });
  const load = f.owner.load((value, guard) => prepareRestoration(value, guard, { refresh: async () => {}, openCanonical: async () => {}, applyScene: () => scene.promise }, () => { committed = true; }));

  await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
  expect(f.owner.blocked).toBe(true); expect(f.owner.base).toBeNull();
  f.owner.edited(); scene.resolve(); await expect(load).rejects.toThrow('Local edits');
  expect(committed).toBe(false); expect(f.owner.base).toBeNull(); f.owner.dispose();
});
test('staged production commit is cancelled when a newer edit lands before head adoption', async () => {
  const f = fixture();

  f.snapshot({ payload: document(), base: { etag: 'remote', revisionId: 'r' } });
  let committed = false, cancelled = false;

  await expect(f.owner.load(async () => {
    const commit = Object.assign(() => { committed = true; }, { cancel: () => { cancelled = true; } });

    f.owner.edited();

    return commit;
  })).rejects.toThrow('Local edits');
  expect(committed).toBe(false); expect(cancelled).toBe(true); expect(f.owner.base).toBeNull(); f.owner.dispose();
});
test('inflight save prevents reload and disposed owner never adopts its late head', async () => {
  const f = fixture();

  await f.owner.load(); const hold = deferred();

  f.hold(() => hold.promise);
  const save = f.owner.save(document());

  await expect(f.owner.load()).rejects.toThrow('captured write');
  f.owner.dispose(); hold.resolve(); await expect(save).rejects.toThrow('lifecycle'); expect(f.owner.base).toBeNull(); expect(f.owner.blocked).toBe(true);
});
