import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './conversations.test.mts';
import { compositeDraft, contextIdentity, editCompositeDraft } from '../src/chat/composite-draft.ts';

const tick = () => new Promise(r => setTimeout(r, 0));

void test('keyed actions overlap without navigation, isolate Stop, retain newer failed-send drafts and reject revoked targets', async () => {
  const f = fixture();

  await f.setup(); const c = f.controller;

  await c.open(f.chats[1]);
  const stopped: string[] = [];

  for (const [id, h] of f.handles) h.handle.stop = () => { stopped.push(id); };

  let reject!: (error: Error) => void;

  f.handles.get('A')!.handle.send = () => { f.handles.get('A')!.snapshot.busy = true;

    return new Promise((_r, j) => { reject = j; }); };

  c.setSessionDraft('A', 'first A'); c.setSessionDraft('B', 'first B');
  assert.equal(c.sendSession('A'), true); assert.equal(c.selected, 'B'); assert.equal(c.sendSession('B'), true);
  c.stopSession('A'); assert.deepEqual(stopped, ['A']);
  c.setSessionDraft('A', 'newer A'); await c.open(f.chats[0]);
  reject(Error('failed A')); await tick();
  assert.equal(c.entries.get('A')!.draft, 'newer A'); assert.equal(c.entries.get('A')!.recovery!.submission, 'first A');
  assert.equal(c.entries.get('B')!.pending, true);
  f.handles.get('B')!.completion.resolve(); await tick();
  c.suspend(); assert.equal(c.sendSession('A'), false); assert.equal(c.continueSession('A'), false); assert.equal(c.createSession(), undefined); c.resume();
  f.runtime.connections = async () => ({ inference: [], storage: [] }); await c.refreshConnections();
  assert.equal(c.sendSession('A'), false); assert.equal(c.sendSession('missing'), false); c.dispose();
});
void test('creation returns identity without stealing selected destination; restore/retry are keyed', async () => {
  const f = fixture();

  await f.setup(); const c = f.controller;

  await c.open(f.chats[1]); const id = c.createSession();

  assert.equal(id, 'C'); assert.equal(c.selected, 'B');
  c.setSessionDraft(id!, 'unsent'); assert.equal(c.entries.get('C')!.draft, 'unsent');
  let saves = 0; const a = f.handles.get('A')!;

  a.snapshot.dirty = true;

  a.handle.retrySave = async () => { saves++; };

  a.emit(); c.flush();
  await c.retrySessionSave('A'); assert.equal(saves, 1); assert.equal(c.selected, 'B');
  a.snapshot.dirty = false; await c.restoreSession('A'); assert.equal(c.selected, 'B');
  a.snapshot.phase = 'interrupted'; let continued = 0;

  a.handle.send = async text => { assert.equal(text, undefined); continued++; };

  assert.equal(c.continueSession('A'), true); await tick(); assert.equal(continued, 1); assert.equal(c.selected, 'B');
  f.runtime.list = async () => ({ chats: [] }); await c.refreshCatalog();
  assert.equal(c.continueSession('A'), false); await c.restoreSession('A'); assert.equal(c.entries.get('A')!.validation, 'missing'); c.dispose();
});
void test('composite drafts preserve ordered exact source revisions and explicit destination, without effects', () => {
  const context = { boardId: 'board', objectId: 'object', objectRevision: '1', source: { imageId: 'image', revision: '1' } };
  const second = { ...context, source: { imageId: 'image', revision: '2' } };

  assert.notEqual(contextIdentity(context), contextIdentity(second));
  const draft = compositeDraft('text', [context, second], { kind: 'existing', scope: 'scope', sessionId: 'A' });

  context.source.revision = 'changed'; assert.equal(draft.contexts[0].source!.revision, '1');
  const edited = editCompositeDraft(draft, { text: 'newer' });

  assert.deepEqual(edited.destination, draft.destination); assert.deepEqual(edited.contexts, draft.contexts); assert.equal(edited.revision, 1);
  assert.throws(() => compositeDraft('', [{ ...context, source: undefined, region: { id: 'r', revision: '1', x: 0, y: 0, width: 1, height: 1 } }], { kind: 'new', creationId: 'request' }));
});
