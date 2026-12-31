import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture, deferred } from './conversations.test.mts';

const workspace = { repository: 'owner/store', workspace: 'available' };

void test('chat discovery has no manually typed scope or preview/Documents dependency and retries clear errors', async () => {
  const f = fixture();

  await f.controller.start(f.runtime);
  let calls = 0;

  f.runtime.workspaces = async () => { calls++;

    if (calls === 1) throw Error('Host connection unavailable');

    return { workspaces: [workspace], notices: ['Other store: request failed'] }; };

  await f.controller.discoverWorkspaces();
  assert.equal(f.controller.workspaceError, 'Host connection unavailable');
  assert.equal(f.controller.workspaceLoading, false);
  assert.deepEqual(f.controller.workspaces, []);
  await f.controller.discoverWorkspaces();
  assert.equal(f.controller.workspaceError, undefined);
  assert.deepEqual(f.controller.workspaces, [workspace]);
  assert.deepEqual(f.controller.workspaceNotices, ['Other store: request failed']);
  assert.equal(f.controller.storage, undefined, 'Discovery does not commit connection or workspace selection');
  f.controller.dispose();
});

void test('late discovery cannot overwrite refresh, changed chat scope, suspension or disposal', async () => {
  const f = fixture();

  await f.setup();
  const old = deferred<{ workspaces: typeof workspace[] }>();

  f.runtime.workspaces = () => old.promise;
  const stale = f.controller.discoverWorkspaces();

  assert.equal(f.controller.workspaceLoading, true);
  f.runtime.workspaces = async () => ({ workspaces: [workspace] });
  await f.controller.discoverWorkspaces();
  old.resolve({ workspaces: [{ ...workspace, workspace: 'stale' }] }); await stale;
  assert.deepEqual(f.controller.workspaces, [workspace]);
  const changed = deferred<{ workspaces: typeof workspace[] }>();

  f.runtime.workspaces = () => changed.promise;
  const changedScope = f.controller.discoverWorkspaces();

  await f.controller.selectConnections(f.inference, f.storage, workspace);
  changed.resolve({ workspaces: [{ ...workspace, workspace: 'old-scope' }] }); await changedScope;
  assert.deepEqual(f.controller.workspaces, []);
  const suspended = deferred<{ workspaces: typeof workspace[] }>();

  f.runtime.workspaces = () => suspended.promise;
  const pending = f.controller.discoverWorkspaces();

  f.controller.suspend();
  f.runtime.workspaces = async () => ({ workspaces: [workspace] });
  f.controller.resume();
  suspended.resolve({ workspaces: [{ ...workspace, workspace: 'background-stale' }] });
  await pending; await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(f.controller.workspaces, [workspace]);
  const disposed = deferred<{ workspaces: typeof workspace[] }>();

  f.runtime.workspaces = () => disposed.promise;
  const last = f.controller.discoverWorkspaces();

  f.controller.dispose(); disposed.resolve({ workspaces: [{ ...workspace, workspace: 'disposed' }] }); await last;
  assert.equal(f.controller.workspaceLoading, false);
  assert.deepEqual(f.controller.workspaces, []);
});

void test('native workspace-free chat does not discover or require GitHub workspace scope', async () => {
  const f = fixture();

  f.runtime.workspaceFreeChat = true;

  f.runtime.workspaces = async () => { assert.fail('Native chat must not query GitHub workspaces'); };

  await f.controller.start(f.runtime);
  await f.controller.discoverWorkspaces();
  assert.equal(await f.controller.selectConnections(f.inference, f.storage), true);
  assert.equal(f.controller.workspace, undefined);
  assert.equal(f.controller.workspaceLoading, false);
  f.controller.dispose();
});
