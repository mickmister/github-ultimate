import { expect, test, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { BrowserRuns } from '../hosted/pi-runs';
import { HydratedPageStorage } from '../src/page-storage';
import { AsyncPageKVStore, PageKVService } from '../src/page-kv';
import { workspaceFixture } from './fixtures/workflow-runs';
import type { PiBridge } from '../hosted/pi-transport';

async function fixture() {
  const connectionId = crypto.randomUUID(), s3Id = crypto.randomUUID(), revision = crypto.randomUUID();
  const settings = new Map<string, string>(), service = new PageKVService(new AsyncPageKVStore({ getItem: async k => settings.get(k) ?? null, setItem: async (k, v) => { settings.set(k, v); } }), () => true);
  const preferences = await HydratedPageStorage.open(r => service.request('https://example.test/pi-web/', r));
  const connection = { id: connectionId, name: 'Workspace store', appId: 1, user: { id: 1, login: 'reader' }, installation: { id: 1, account: 'owner' } };
  const evidence = { id: s3Id, revision, name: 'Evidence', endpoint: 'https://s3.example.test', bucket: 'private', prefix: 'publisher/', region: 'auto', addressing: 'path', allowRead: true, allowUpload: false, allowOverwrite: false, hostedGrants: [] };
  const root = 'publisher/qrspi-hosted/', data = new Map<string, unknown>();

  const make = (workspace: string, run: number) => {
    const binding = { schemaVersion: 2, workspace, workspace_ref: `ws-${String(run).padStart(32, 'a')}`, thread: 'thread', process: `process-${run}` };
    const hash = createHash('sha256').update(JSON.stringify(binding)).digest('hex'), reference = `development/${hash}`;
    const row = { schemaVersion: 1, binding, executionId: `${run}-1`, repository: 'owner/engine', reference, createdAt: `2026-12-0${run}T00:00:00Z`, task: `Task for ${workspace}` };

    data.set(`${root}run-index/${binding.workspace_ref}/${run}-1.json`, row);
    data.set(`${root}${reference}/identity.json`, { binding, executionId: row.executionId, request: { task: row.task } });
    data.set(`${root}${reference}/progress.json`, { binding, executionId: row.executionId, status: 'running', cycle: 0 });

    return row;
  };

  const first = make('workspace-a', 1), second = make('workspace-b', 2);
  let revoked = false;
  const send = vi.fn(async (r: any) => {
    if (r.operation === 'connections') return revoked ? [] : [connection];

    if (r.operation === 'repositories') return [{ full_name: 'owner/storage' }, { full_name: 'owner/engine' }];

    if (r.operation === 'loadNavigation') return { connectionId, installationId: 1, repository: 'owner/storage', workspace: 'workspace-a' };

    if (r.operation === 's3Connections') return [evidence];

    if (r.operation === 'gitRefs') return r.prefix === 'documents/' ? ['workspace-a', 'workspace-b'].map(w => ({ ref: `refs/documents/${w}`, object: { sha: workspaceFixture(w).commit } })) : [];

    if (r.operation === 's3List') return { objects: [...data].filter(([key]) => key.startsWith(r.prefix)).map(([key, value]) => ({ key, size: Buffer.byteLength(JSON.stringify(value)) })) };

    if (r.operation === 's3Read') { const value = data.get(r.key);

      if (!value) return { key: r.key, missing: true };

      const text = JSON.stringify(value);

      return { key: r.key, size: Buffer.byteLength(text), base64: Buffer.from(text).toString('base64') }; }

    if (r.operation === 'actionsRead') return r.kind === 'jobs' ? { jobs: [], total_count: 0 } : { id: r.run, run_attempt: r.attempt, status: 'in_progress' };

    throw Error(`Unexpected ${r.operation}`);
  });

  return { runs: new BrowserRuns(send as PiBridge, async () => preferences), preferences, send, first, second, data, root, revoke: () => { revoked = true; } };
}

test('one default store is adopted and persisted; list is workspace-filtered and never loads transcripts or dispatches', async () => {
  const f = await fixture();

  expect((await f.runs.setup()).current?.repository).toBe('owner/storage');
  expect(f.preferences.getItem('pi-web:default-workspace-store:v1')).toContain('owner/storage');
  expect((await f.runs.list()).rows.map(r => r.executionId)).toEqual(['2-1', '1-1']);
  expect((await f.runs.list({ repository: 'owner/storage', workspace: 'workspace-a' })).rows.map(r => r.executionId)).toEqual(['1-1']);
  expect(f.send.mock.calls.some(([r]) => r.operation === 'workflowStart' || r.operation === 'inferenceComplete' || r.key?.includes('/evidence/'))).toBe(false);
  await expect(f.runs.list({ repository: 'other/store', workspace: 'workspace-a' })).rejects.toThrow('outside');
  f.revoke(); await expect(f.runs.list()).rejects.toThrow('unavailable');
});
test('exact detail reads retained inputs and refuses a changed execution identity before Actions access', async () => {
  const f = await fixture();

  await f.runs.setup();
  expect((await f.runs.detail(f.first)).inputs.task).toBe('Task for workspace-a');
  f.data.set(`${f.root}${f.first.reference}/identity.json`, { binding: f.second.binding, executionId: f.first.executionId, request: {} });
  const count = f.send.mock.calls.filter(([r]) => r.operation === 'actionsRead').length;

  await expect(f.runs.detail(f.first)).rejects.toThrow('identity mismatch');
  expect(f.send.mock.calls.filter(([r]) => r.operation === 'actionsRead')).toHaveLength(count);
});
test('a digest-preserving binding is not reordered by validation and malformed index paths are rejected', async () => {
  const f = await fixture();

  await f.runs.setup();
  const row = (await f.runs.list()).rows[0];

  expect(Object.keys(row.binding)[0]).toBe('schemaVersion');
  f.data.set(`${f.root}run-index/${f.first.binding.workspace_ref}/1-1.json`, { ...f.first, reference: 'development/' + '0'.repeat(64) });
  await expect(f.runs.list()).rejects.toThrow('binding mismatch');
});
