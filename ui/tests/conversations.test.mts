import { test } from 'node:test';
import assert from 'node:assert/strict';
// @ts-ignore Node22 executes this dependency-free controller directly.
import { ConversationController, CACHE_KEY, SELECTION_KEY, LIMITS, decodeCache, previews } from '../src/chat/controller.ts';
import type { Handle, Runtime, Snapshot, SavedChat } from '../src/chat/contracts.ts';

export const deferred = <T,>() => { let resolve!: (value: T) => void; const promise = new Promise<T>(r => { resolve = r; });

  return { promise, resolve }; };

const workspace = { repository: 'owner/repo', workspace: 'main' };
const settle = () => new Promise(r => setTimeout(r, 70));

export function fixture() {
  const data = new Map<string, string>();
  const persistence = { getItem: (k: string) => data.get(k) || null, setItem: (k: string, v: string) => { data.set(k, v); }, removeItem: (k: string) => { data.delete(k); } };
  const inference = { id: 'i', revision: '1', name: 'Inference', model: 'model' };
  const storage = { id: 's', revision: '1', name: 'Storage', allowRead: true, allowUpload: true };
  const chats: SavedChat[] = ['A', 'B'].map(id => ({ sessionId: id, reference: `ref-${id}`, label: id, updatedAt: '', messageCount: 1, workspace }));
  const handles = new Map<string, ReturnType<typeof makeHandle>>();

  function makeHandle(id: string) {
    const listeners = new Set<() => void>();
    const snapshot: Snapshot = { sessionId: id, reference: `ref-${id}`, title: id, messages: [{ role: 'assistant', content: `History ${id}` }], busy: false, dirty: false, phase: 'idle' };
    const completion = deferred<void>();
    const handle: Handle = { snapshot: () => snapshot, subscribe: fn => { listeners.add(fn);

        return () => { listeners.delete(fn); }; }, send: async text => { snapshot.busy = true; snapshot.messages.push({ role: 'user', content: text }); emit(); await completion.promise; snapshot.messages.push({ role: 'assistant', content: `Reply ${id}` }); snapshot.busy = false; emit(); }, stop: () => {}, retrySave: async () => {} };

    function emit() { for (const fn of listeners) fn(); }

    return { handle, snapshot, completion, emit, listeners };
  }

  for (const chat of chats) handles.set(chat.sessionId, makeHandle(chat.sessionId));
  const runtime: Runtime = { protocolVersion: 2, connections: async () => ({ inference: [inference], storage: [storage] }), storageId: () => 'account-bucket-prefix', list: async () => ({ chats }), restore: async (_i, _s, id) => handles.get(id)!.handle, create: () => { const h = makeHandle('C');

      h.snapshot.reference = ''; handles.set('C', h);

      return h.handle; } };
  const controller = new ConversationController(persistence);

  const setup = async () => { await controller.start(runtime); await controller.selectConnections(inference, storage, workspace); await new Promise(r => setTimeout(r, 0)); };

  return { controller, runtime, inference, storage, chats, handles, data, persistence, setup };
}

void test('two real handle lifecycles: synchronous acceptance, isolated drafts/work/errors, switch during sends', async () => {
  const f = fixture();

  await f.setup(); const c = f.controller;

  c.setDraft(' hello A '); assert.equal(c.send(), true); assert.equal(c.send(), false); assert.equal(c.current()!.draft, '');
  c.setDraft('A next'); await c.open(f.chats[1]); c.setDraft('hello B'); assert.equal(c.send(), true);
  await Promise.resolve();
  assert.equal(f.handles.get('A')!.snapshot.messages.at(-1)!.content, ' hello A ');
  assert.equal(f.handles.get('B')!.snapshot.messages.at(-1)!.content, 'hello B');
  f.handles.get('A')!.completion.resolve(); await new Promise(r => setTimeout(r, 0));
  assert.equal(c.current()!.chat.sessionId, 'B'); assert.ok(!c.current()!.messages.some(m => m.content === 'Reply A'));
  await c.open(f.chats[0]); assert.equal(c.current()!.draft, 'A next'); assert.equal(c.current()!.messages.at(-1)!.content, 'Reply A');
  f.handles.get('B')!.completion.resolve(); c.dispose();
});
void test('cold restart paints last opened cached window before delayed list and restore; cannot send preview', async () => {
  const f = fixture();

  await f.setup(); await f.controller.open(f.chats[1]); f.controller.setDraft('B draft'); f.controller.dispose();
  const list = deferred<{ chats: SavedChat[] }>(); const restore = deferred<Handle>();

  f.runtime.list = () => list.promise; f.runtime.restore = () => restore.promise;
  const c = new ConversationController(f.persistence); const starting = c.start(f.runtime);

  await new Promise(r => setTimeout(r, 0));
  assert.equal(c.selected, 'B'); assert.equal(c.current()!.messages[0].content, 'History B'); assert.equal(c.current()!.draft, 'B draft'); assert.equal(c.current()!.stale, true); assert.equal(c.send(), false);
  restore.resolve(f.handles.get('B')!.handle); list.resolve({ chats: f.chats }); await starting;
  await settle(); assert.equal(c.current()!.stale, false); c.dispose();
});
void test('scope revisions reject old restore and subscriptions and purge revoked selection', async () => {
  const f = fixture();

  await f.setup();
  const pending = deferred<Handle>();

  f.runtime.restore = () => pending.promise;
  const opening = f.controller.open(f.chats[1]);

  f.runtime.connections = async () => ({ inference: [f.inference], storage: [{ ...f.storage, revision: '2' }] });
  await f.controller.refreshConnections(); pending.resolve(f.handles.get('B')!.handle); await opening;
  f.handles.get('A')!.snapshot.messages.push({ role: 'assistant', content: 'late secret' }); f.handles.get('A')!.emit();
  assert.equal(f.controller.selected, undefined); assert.equal(f.controller.entries.size, 0); assert.equal(f.data.has(CACHE_KEY), false); assert.equal(f.data.has(SELECTION_KEY), false); f.controller.dispose();
});
void test('corruption, huge payloads, bounded windows/catalog and local eviction never mutate canonical history', async () => {
  assert.equal(decodeCache('{bad', 's'), undefined); assert.equal(decodeCache('x'.repeat(LIMITS.bytes + 1), 's'), undefined);
  const f = fixture();

  await f.setup();
  const h = f.handles.get('A')!;

  h.snapshot.messages = Array.from({ length: 300 }, () => ({ role: 'toolResult', content: [{ type: 'text', text: '😀'.repeat(20000) }] })); h.emit();
  f.controller.flush(); const raw = f.data.get(CACHE_KEY)!;

  assert.ok(new TextEncoder().encode(raw).length <= LIMITS.bytes);
  const cache = decodeCache(raw, f.controller.scope)!;

  assert.ok(cache.windows.every(w => w.messages.length <= LIMITS.messages)); assert.ok(raw.includes('Preview truncated')); assert.equal(h.snapshot.messages.length, 300); assert.equal(previews(h.snapshot).length, 80);
  f.runtime.list = async () => ({ chats: Array.from({ length: 100 }, (_, n) => ({ ...f.chats[0], sessionId: String(n) })) });
  await f.controller.refreshCatalog(); assert.equal(f.controller.catalog.length, 40); assert.match(f.controller.status, /Load older chats/);
  f.controller.loadOlderChats(); assert.equal(f.controller.catalog.length, 80);
  assert.equal(decodeCache(raw, 'different account'), undefined); f.controller.dispose();
});
void test('delayed checkpoint refresh cannot steal selection from another chat', async () => {
  const f = fixture();

  await f.setup();
  f.controller.flush(); f.controller.dispose();
  const slow = deferred<Handle>();
  const restore = f.runtime.restore.bind(f.runtime);

  f.runtime.restore = (_i, _s, id, reference) => id === 'A' && reference === 'ref-A' ? slow.promise : restore(_i, _s, id, reference);
  f.runtime.list = async () => ({ chats: [{ ...f.chats[0], reference: 'new-A' }, f.chats[1]] });
  const c = new ConversationController(f.persistence);

  await c.start(f.runtime);
  await c.open(f.chats[1]); slow.resolve(f.handles.get('A')!.handle);
  await new Promise(r => setTimeout(r, 0)); assert.equal(c.selected, 'B'); c.dispose();
});
void test('deleted catalog entry disables sending even after a successful cached restore', async () => {
  const f = fixture();

  await f.setup(); f.runtime.list = async () => ({ chats: [] });
  await f.controller.refreshCatalog(); f.controller.setDraft('must not send');
  assert.equal(f.controller.send(), false); assert.match(f.controller.current()!.error!, /missing, inaccessible/); f.controller.dispose();
});
void test('catalog-before-restore rejects missing chat and late handle emissions, retry never saves', async () => {
  const f = fixture();

  await f.setup(); f.controller.dispose();
  const restore = deferred<Handle>();

  f.runtime.restore = () => restore.promise; f.runtime.list = async () => ({ chats: [] });
  let saves = 0;

  f.handles.get('A')!.handle.retrySave = async () => { saves++; };

  const c = new ConversationController(f.persistence);

  await c.start(f.runtime);
  restore.resolve(f.handles.get('A')!.handle); await settle();
  f.handles.get('A')!.emit(); await settle(); c.setDraft('blocked');
  assert.equal(c.send(), false); assert.equal(c.current()!.validation, 'missing');
  await c.retryRestore(); await c.retrySave(); assert.equal(saves, 0); c.dispose();
});
void test('unconfirmed cache survives older canonical attach, including in-flight submission markers', async () => {
  const f = fixture();

  await f.setup(); const h = f.handles.get('A')!;

  h.snapshot.messages.push({ role: 'assistant', content: 'UNSAVED REPLY' }); h.snapshot.dirty = true; h.snapshot.saveError = 'upload failed'; h.emit();
  f.controller.flush(); f.controller.dispose();
  h.snapshot.messages.pop(); h.snapshot.dirty = false; h.snapshot.saveError = undefined;
  const c = new ConversationController(f.persistence);

  await c.start(f.runtime); await settle();
  assert.ok(c.current()!.recovery!.messages.some(m => m.content === 'UNSAVED REPLY'));
  assert.match(c.current()!.recovery!.reason, /upload failed/); assert.equal(c.current()!.messages.at(-1)!.content, 'History A');
  c.setDraft('in flight'); c.send(); c.flush();
  assert.match(f.data.get(CACHE_KEY)!, /in flight/); assert.match(f.data.get(CACHE_KEY)!, /UNSAVED REPLY/); c.dispose();
});
void test('successive failed-save restarts merge newest previews, rotate old evidence and keep flush idempotent', async () => {
  const f = fixture();

  await f.setup(); const h = f.handles.get('A')!;
  const saved = [...h.snapshot.messages];

  const fail = (text: string) => { h.snapshot.messages = [...saved, { role: 'assistant', content: text }]; h.snapshot.dirty = true; h.snapshot.saveError = `save failed: ${text}`; h.emit(); };

  const canonical = () => { h.snapshot.messages = [...saved]; h.snapshot.dirty = false; h.snapshot.saveError = undefined; };

  fail('UNSAVED A'); f.controller.dispose(); canonical();
  const second = new ConversationController(f.persistence);

  await second.start(f.runtime); await settle();
  assert.ok(second.current()!.recovery!.messages.some(m => m.content === 'UNSAVED A'));
  fail('UNSAVED B'); second.flush(); second.flush(); second.dispose(); canonical();
  const third = new ConversationController(f.persistence);

  await third.start(f.runtime); await settle();
  assert.deepEqual(third.current()!.messages.map(m => m.content), ['History A']);
  assert.ok(third.current()!.recovery!.messages.some(m => m.content === 'UNSAVED B'));
  assert.ok(third.current()!.recovery!.messages.some(m => m.content === 'UNSAVED A'));
  h.snapshot.messages = Array.from({ length: 100 }, (_, n) => ({ role: 'assistant', content: `Newest ${n}` })); h.snapshot.dirty = true; h.emit(); third.flush();
  const before = JSON.stringify(third.current()!.recovery);

  for (let n = 0; n < 10; n++) third.flush();
  assert.equal(JSON.stringify(third.current()!.recovery), before); assert.equal(third.current()!.recovery!.messages.at(-1)!.content, 'Newest 99');
  assert.match(third.current()!.recovery!.reason, /Older recovery evidence evicted/);
  third.setDraft('latest in-flight'); assert.equal(third.send(), true); third.flush();
  assert.equal(decodeCache(f.data.get(CACHE_KEY)!, third.scope)!.windows[0].recovery!.submission, 'latest in-flight'); third.dispose();
});
for (const result of ['removal', 'reassignment', 'list failure'] as const) void test(`newly durable local chat loses exemption on ${result}, including late events and save retry`, async () => {
  const f = fixture();

  await f.setup(); f.controller.create(); const h = f.handles.get('C')!;

  assert.equal(f.controller.current()!.validation, 'local'); assert.equal(f.controller.current()!.stale, false);
  let saves = 0;

  h.handle.retrySave = async () => { saves++; };

  const late = [...h.listeners];
  const listing = deferred<{ chats: SavedChat[] }>();

  f.runtime.list = result === 'list failure' ? async () => { throw Error('offline'); } : () => listing.promise;
  h.snapshot.reference = 'durable-C'; h.snapshot.messages.push({ role: 'assistant', content: 'LOCAL UNSAVED' }); h.snapshot.dirty = true; h.snapshot.saveError = 'failed later save'; h.emit();
  // Even before the coalesced notification, actions detect the durable reference.
  f.controller.setDraft('blocked'); assert.equal(f.controller.send(), false); await f.controller.retrySave(); assert.equal(saves, 0);
  listing.resolve({ chats: result === 'reassignment' ? [{ ...f.chats[0], sessionId: 'C', reference: 'durable-C', workspace: { ...workspace, workspace: 'elsewhere' } }] : [] });
  await settle();
  assert.equal(f.controller.current()!.validation, result === 'list failure' ? 'unknown' : 'missing'); assert.equal(f.controller.current()!.handle, undefined);
  for (const notify of late) notify(); h.emit(); await settle();
  assert.equal(f.controller.send(), false); await f.controller.retrySave(); assert.equal(saves, 0);
  f.controller.flush(); const recovery = decodeCache(f.data.get(CACHE_KEY)!, f.controller.scope)!.windows[0].recovery!;

  assert.ok(recovery.messages.some(m => m.content === 'LOCAL UNSAVED')); assert.ok(!f.controller.catalog.some(c => c.sessionId === 'C') || result === 'list failure'); f.controller.dispose();
});
void test('drafts are intact, failed admission recovers without replacing newer draft, interrupted text is rejected', async () => {
  const f = fixture();

  await f.setup(); const c = f.controller;

  c.setDraft('x'.repeat(10000)); assert.equal(c.current()!.draft.length, 10000); c.flush();
  const cached = decodeCache(f.data.get(CACHE_KEY)!, c.scope)!;

  assert.equal(cached.windows[0].draft.length, LIMITS.draft); assert.match(cached.windows[0].draftNotice!, /8192/);
  f.handles.get('A')!.snapshot.phase = 'interrupted'; c.setDraft('next'); assert.equal(c.send(), false); assert.equal(c.current()!.draft, 'next');
  f.handles.get('A')!.snapshot.phase = 'idle';

  f.handles.get('A')!.handle.send = async () => { throw Error('admission denied'); };

  assert.equal(c.send(), true); await settle(); assert.equal(c.current()!.draft, 'next');
  assert.equal(c.send(), true); c.setDraft('newer'); await settle(); assert.equal(c.current()!.draft, 'newer'); assert.equal(c.current()!.recovery!.submission, 'next'); c.dispose();
});
void test('stream notifications and snapshot reads are coalesced; navigation does not rerender per token', async () => {
  const f = fixture();

  await f.setup(); const h = f.handles.get('A')!;
  let reads = 0, updates = 0, navigation = 0;
  const original = h.handle.snapshot.bind(h.handle);

  h.handle.snapshot = () => { reads++;

    return original(); };

  f.controller.subscribe(() => updates++); f.controller.subscribeNavigation(() => navigation++);
  for (let n = 0; n < 400; n++) h.emit();
  await settle(); assert.ok(reads <= 2); assert.ok(updates <= 2); assert.equal(navigation, 0);
  reads = 0; updates = 0;

  for (let batch = 0; batch < 30; batch++) { for (let token = 0; token < 50; token++) h.emit(); await new Promise(r => setTimeout(r, 10)); }

  await settle(); assert.ok(reads <= 10, `sustained reads: ${reads}`); assert.ok(updates <= 10, `sustained notifications: ${updates}`); assert.equal(navigation, 0);
  h.snapshot.messages = Array.from({ length: 180 }, (_, n) => ({ role: 'assistant', content: n === 0 ? 'z'.repeat(8000) : String(n) })); h.emit(); await settle();
  assert.equal(f.controller.current()!.messages.length, 80); f.controller.loadOlderMessages(); f.controller.loadOlderMessages(); assert.equal(f.controller.current()!.messages.length, 180);
  f.controller.reveal('A:0'); assert.equal(f.controller.current()!.messages[0].content.length, 8000);
  f.controller.flush(); assert.ok(new TextEncoder().encode(f.data.get(CACHE_KEY)!).length <= LIMITS.bytes); f.controller.dispose();
});
void test('workspace switch rejects late restore and isolates last-opened identity', async () => {
  const f = fixture();

  await f.setup(); const slow = deferred<Handle>();

  f.runtime.restore = () => slow.promise;
  const opening = f.controller.open(f.chats[1]);

  await f.controller.selectConnections(f.inference, f.storage, { repository: 'owner/other', workspace: 'other' });
  slow.resolve(f.handles.get('B')!.handle); await opening;
  assert.equal(f.controller.selected, undefined); assert.equal(f.controller.entries.size, 0); assert.equal(f.controller.catalog.length, 0); f.controller.dispose();
});
void test('missing chat and restore failure stay explicit, never create a fabricated session', async () => {
  const f = fixture();

  await f.setup();

  f.runtime.restore = async () => { throw Error('access denied'); };

  await f.controller.open(f.chats[1]); assert.match(f.controller.current()!.error!, /access denied/); assert.equal(f.controller.send(), false); assert.equal(f.handles.has('C'), false); f.controller.dispose();
});
