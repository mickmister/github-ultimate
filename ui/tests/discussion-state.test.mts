import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './conversations.test.mts';
import { DiscussionState } from '../src/chat/discussion-state.ts';

void test('portable restoration binds retained allocation and ordered failed draft to current scope without creating/replaying', async () => {
  const f = fixture();

  await f.setup();
  const state = new DiscussionState(f.controller, { kind: 'new', creationId: 'same-allocation' });

  state.add(context); state.edit({ text: 'portable unsent' });
  const portable = state.export('logical-storage');

  portable.creations = [{ creationId: 'same-allocation', storage: 'logical-storage', sessionId: 'missing-checkpoint' }];
  portable.failed = structuredClone(portable.draft);
  const restored = new DiscussionState(f.controller, { kind: 'new', creationId: 'different' });
  let creates = 0;

  f.runtime.create = () => { creates++;

    throw Error('must not create'); };

  restored.restore(portable, 'logical-storage');
  assert.equal(restored.draft.text, 'portable unsent'); assert.equal(restored.failed?.text, 'portable unsent');
  assert.deepEqual(restored.export('logical-storage').creations, portable.creations);
  assert.equal(await restored.send(), false); assert.equal(creates, 0);
  assert.throws(() => restored.restore(portable, 'wrong-storage'));
  f.controller.dispose();
});
void test('failed foreign destination and stale prepared restoration preserve every current field', async () => {
  const f = fixture();

  await f.setup();
  const state = new DiscussionState(f.controller, { kind: 'new', creationId: 'local' });

  state.add(context); state.edit({ text: 'local meaningful draft' });
  const before = state.export('logical-storage');
  const incoming = structuredClone(before);

  incoming.draft.text = 'incoming';
  incoming.failed = { ...structuredClone(incoming.draft), destination: { kind: 'existing', storage: 'foreign', sessionId: 'A' } };
  assert.throws(() => state.restore(incoming, 'logical-storage'), /original authorized/);
  assert.deepEqual(state.export('logical-storage'), before);
  delete incoming.failed;
  const commit = state.prepareRestore(incoming, 'logical-storage');

  assert.deepEqual(state.export('logical-storage'), before);
  state.edit({ text: 'newer while prepared' });
  assert.throws(commit, /changed/); assert.equal(state.draft.text, 'newer while prepared');
  f.controller.dispose();
});
const context = { boardId: 'board', objectId: 'object', objectRevision: '1', source: { imageId: 'image', revision: '1' } };

void test('host composer retains one new destination across failures, captures ordered context, and never overwrites newer edits', async () => {
  const f = fixture();

  await f.setup(); const c = f.controller;

  await c.open(f.chats[1]);
  const state = new DiscussionState(c, { kind: 'new', creationId: 'create-once' });

  state.add(context); state.add({ ...context, objectId: 'second' }); state.edit({ text: 'initial' });
  const originalCreate = f.runtime.create.bind(f.runtime);
  let creates = 0, reject!: (error: Error) => void;

  f.runtime.create = (...args) => {
    creates++; const handle = originalCreate(...args);

    handle.send = (_text, admission) => { assert.deepEqual(admission?.contexts.map(item => item.objectId), ['object', 'second']);

      return new Promise((_resolve, fail) => { reject = fail; }); };

    return handle;
  };

  const sending = state.send();

  state.edit({ text: 'newer' }); reject(Error('Controlled failure'));
  assert.equal(await sending, false); assert.equal(state.draft.text, 'newer'); assert.equal(state.failed?.text, 'initial'); assert.equal(c.selected, 'B');
  const retry = state.send();

  reject(Error('Retry failed')); assert.equal(await retry, false); assert.equal(creates, 1);
  assert.equal(c.entries.get('C')?.pending, false); c.dispose();
});
void test('explicit existing destinations overlap and isolate Stop without navigation or stale scope completion', async () => {
  const f = fixture();

  await f.setup(); const c = f.controller;

  await c.open(f.chats[1]);
  const a = new DiscussionState(c, { kind: 'existing', scope: c.scope, sessionId: 'A' });
  const b = new DiscussionState(c, { kind: 'existing', scope: c.scope, sessionId: 'B' });

  for (const state of [a, b]) { state.add(context); state.edit({ text: 'comment' }); }

  const stopped: string[] = [];

  for (const [id, value] of f.handles) value.handle.stop = () => { stopped.push(id); };

  const first = a.send(), second = b.send();

  c.stopSession('A'); assert.deepEqual(stopped, ['A']); assert.equal(c.selected, 'B');
  c.suspend(); f.handles.get('A')!.completion.resolve(); f.handles.get('B')!.completion.resolve();
  assert.equal(await first, false); assert.equal(await second, false); assert.equal(a.draft.text, 'comment'); assert.equal(b.draft.text, 'comment'); c.dispose();
});
void test('one production composer can switch explicit destination while another send runs without clearing either chat draft', async () => {
  const f = fixture();

  await f.setup(); const c = f.controller;

  await c.open(f.chats[1]);
  c.setSessionDraft('A', 'ordinary unsent A'); c.setSessionDraft('B', 'ordinary unsent B');
  const state = new DiscussionState(c, { kind: 'existing', scope: c.scope, sessionId: 'A' });

  state.add(context); state.edit({ text: 'first discussion' });
  const first = state.send();

  assert.equal(state.pending, true);
  state.edit({ destination: { kind: 'existing', scope: c.scope, sessionId: 'B' }, text: 'second discussion' });
  assert.equal(state.pending, false); const second = state.send();

  assert.equal(state.pending, true);
  f.handles.get('A')!.completion.resolve(); await first;
  assert.equal(state.draft.text, 'second discussion'); assert.equal(state.pending, true);
  f.handles.get('B')!.completion.resolve(); await second;
  assert.equal(c.entries.get('A')?.draft, 'ordinary unsent A'); assert.equal(c.entries.get('B')?.draft, 'ordinary unsent B'); c.dispose();
});
