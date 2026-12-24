import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ForegroundAccess } from '../src/chat/app-state.ts';
import { mountConversation } from '../src/chat/provider-lifecycle.ts';
import { fixture, deferred } from './conversations.test.mts';

const tick = () => new Promise(resolve => setTimeout(resolve, 20));

void test('actual provider wiring fences AppState pending refresh, suspends polls, retains selection on resume and clears true revocation', async () => {
  const f = fixture();

  await f.setup();
  let change!: (state: string) => void, calls = 0;
  const access = new ForegroundAccess('active');
  const appState = { addEventListener: (_event: 'change', listener: (state: string) => void) => { change = listener;

      return { remove() {} }; } };
  const pending = deferred<Awaited<ReturnType<typeof f.runtime.connections>>>();

  f.runtime.connections = () => { calls++;

    return calls === 2 ? pending.promise : Promise.resolve({ inference: [f.inference], storage: [f.storage] }); };

  const cleanup = mountConversation(f.controller, { loadRuntime: async () => f.runtime, initialWorkspace: () => undefined, onBackground: (flush, resume) => access.observe(appState, flush, resume) }, 10);

  await tick(); // startup and pending poll
  const staleAccess = access.fence();

  change('inactive'); const before = calls;

  await tick(); assert.equal(calls, before); assert.equal(f.controller.send(), false);
  change('active'); assert.equal(staleAccess(), false); assert.equal(access.fence()(), true); await tick();
  // The stale result would falsely revoke the selected credentials without fencing.
  pending.resolve({ inference: [], storage: [] }); await tick();
  assert.equal(f.controller.storage?.id, f.storage.id); assert.equal(f.controller.selected, 'A');
  assert.doesNotMatch(f.controller.status, /revoked|unavailable/);
  assert.equal(f.handles.get('A')!.snapshot.messages.length, 1); // no implicit replay
  f.runtime.connections = async () => ({ inference: [], storage: [] }); await tick();
  assert.equal(f.controller.storage, undefined); assert.equal(f.controller.selected, undefined); assert.match(f.controller.status, /revoked/);
  cleanup();
});
