import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { onBackground } from '../src/chat/web-lifecycle.ts';
import { mountConversation } from '../src/chat/provider-lifecycle.ts';
import { CACHE_KEY, SELECTION_KEY } from '../src/chat/controller.ts';
import { fixture, deferred } from './conversations.test.mts';

const tick = () => new Promise(resolve => setTimeout(resolve, 25));

function browser(visibilityState: DocumentVisibilityState = 'visible') {
  const doc = Object.assign(new EventTarget(), { visibilityState });
  const win = new EventTarget();

  return { doc, win, visibility(state: DocumentVisibilityState) { doc.visibilityState = state; doc.dispatchEvent(new Event('visibilitychange')); }, page(type: 'pagehide' | 'pageshow') { win.dispatchEvent(new Event(type)); } };
}

void test('production web platform exports the tested lifecycle adapter', () => {
  assert.match(readFileSync(new URL('../src/chat/platform.web.ts', import.meta.url), 'utf8'), /export \{ onBackground \} from '\.\/web-lifecycle'/);
});
void test('browser adapter pairs and deduplicates visibility/page events, initializes hidden and removes every listener', () => {
  const b = browser('hidden'); let suspends = 0, resumes = 0;
  const remove = onBackground(() => suspends++, () => resumes++, b.doc, b.win);

  assert.equal(suspends, 1);
  b.page('pagehide'); b.visibility('visible'); assert.equal(resumes, 0); // pagehide wins until pageshow
  b.page('pageshow'); b.page('pageshow'); assert.equal(resumes, 1);
  b.page('pagehide'); b.page('pageshow'); assert.deepEqual([suspends, resumes], [2, 2]);
  b.visibility('hidden'); b.page('pagehide'); b.page('pageshow'); assert.equal(resumes, 2); // still hidden
  b.visibility('visible'); assert.deepEqual([suspends, resumes], [3, 3]);
  remove(); b.page('pagehide'); b.visibility('hidden'); b.page('pageshow'); b.visibility('visible');
  assert.deepEqual([suspends, resumes], [3, 3]);
});
void test('actual web adapter + provider + controller resume sending and polling, fence discovery/catalog and preserve real revocation', async () => {
  const f = fixture();

  await f.setup(); const c = f.controller, b = browser();
  let calls = 0, stops = 0;
  const h = f.handles.get('A')!;

  h.handle.stop = () => { stops++; };

  f.runtime.connections = async () => { calls++;

    return { inference: [f.inference], storage: [f.storage] }; };

  const cleanup = mountConversation(c, { loadRuntime: async () => f.runtime, initialWorkspace: () => c.workspace, onBackground: (suspend, resume) => onBackground(suspend, resume, b.doc, b.win) }, 10);

  try {
    await tick(); c.setDraft('retained draft'); assert.equal(c.canSend(), true);
    b.visibility('hidden'); assert.equal(c.canSend(), false); b.visibility('visible'); await tick();
    assert.equal(c.canSend(), true); assert.equal(c.current()!.draft, 'retained draft');
    stops = 0;
    const discovery = deferred<Awaited<ReturnType<typeof f.runtime.connections>>>();
    const listing = deferred<Awaited<ReturnType<typeof f.runtime.list>>>();
    const connections = f.runtime.connections.bind(f.runtime), list = f.runtime.list.bind(f.runtime);

    f.runtime.connections = () => { calls++;

      return discovery.promise; };

    f.runtime.list = () => listing.promise;
    const pendingDiscovery = c.refreshConnections(), pendingCatalog = c.refreshCatalog();

    b.visibility('hidden'); b.page('pagehide'); assert.equal(stops, 1);
    const before = calls;

    await tick(); assert.equal(calls, before); assert.equal(c.send(), false);
    assert.equal(c.selected, 'A'); assert.equal(c.current()!.draft, 'retained draft'); assert.ok(f.data.has(CACHE_KEY));
    f.runtime.connections = connections; f.runtime.list = list;
    b.visibility('visible'); assert.equal(c.canSend(), false); // waits for pageshow
    b.page('pageshow'); await tick(); const resumed = calls;

    discovery.resolve({ inference: [], storage: [] }); listing.resolve({ chats: [] });
    await Promise.all([pendingDiscovery, pendingCatalog]); await tick();
    assert.ok(calls > resumed, 'polling restarts'); assert.equal(c.storage?.id, f.storage.id);
    assert.equal(c.selected, 'A'); assert.equal(c.current()!.draft, 'retained draft'); assert.equal(c.canSend(), true);
    assert.equal(h.snapshot.messages.length, 1, 'no submission replay');
    // bfcache-style pagehide/pageshow, with no visibilitychange at all.
    b.page('pagehide'); assert.equal(c.canSend(), false); b.page('pageshow'); await tick();
    assert.equal(c.canSend(), true); assert.equal(c.send(), true, 'actual send accepted after revalidation');
    h.completion.resolve(); await tick(); assert.equal(h.snapshot.messages.filter(m => m.role === 'user').length, 1);
    f.runtime.connections = async () => ({ inference: [], storage: [] });
    b.page('pagehide'); b.page('pageshow'); await tick();
    assert.equal(c.storage, undefined); assert.equal(c.selected, undefined); assert.equal(f.data.has(SELECTION_KEY), false); assert.match(c.status, /revoked/);
  } finally { cleanup(); }

  const before = calls;

  b.visibility('hidden'); b.visibility('visible'); b.page('pagehide'); b.page('pageshow'); await tick(); assert.equal(calls, before);
});
void test('browser cleanup fences pending runtime load and discovery and stops polls', async () => {
  const f = fixture(), b = browser(); const runtime = deferred<typeof f.runtime>();
  const cleanup = mountConversation(f.controller, { loadRuntime: () => runtime.promise, initialWorkspace: () => undefined, onBackground: (s, r) => onBackground(s, r, b.doc, b.win) }, 10);

  cleanup(); runtime.resolve(f.runtime); await tick(); assert.equal(f.controller.runtime, undefined);
  await f.setup(); const pending = deferred<Awaited<ReturnType<typeof f.runtime.connections>>>();
  let calls = 0;

  f.runtime.connections = () => { calls++;

    return pending.promise; };

  const remove = mountConversation(f.controller, { loadRuntime: async () => f.runtime, initialWorkspace: () => f.controller.workspace, onBackground: (s, r) => onBackground(s, r, b.doc, b.win) }, 10);

  await tick(); remove(); const before = calls;

  pending.resolve({ inference: [], storage: [] });
  b.page('pagehide'); b.page('pageshow'); await tick(); assert.equal(calls, before); assert.equal(f.controller.storage?.id, f.storage.id);
});
