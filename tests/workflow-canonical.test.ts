import { expect, test, vi } from 'vitest';
import { Connections, type ConnectionRecord } from '../src/connections';
import { canonicalWorkflowPiTools } from '../hosted/workflow-canonical-pi';
import { invokeCanonicalWorkflow } from '../src/workflow-canonical';
import { build } from 'esbuild';
import { MobileGitHub } from '../src/mobile-github';

const id = '12345678-1234-4234-8234-123456789abc';
const scope = { id, installationId: 10, userId: 20, workspace: 'test' };

function fixture(pat = false, configured = true) {
  const record: ConnectionRecord = { id, name: 'App', appId: 30, clientId: 'client', user: { login: 'user', id: 20 },
    installation: { id: 10, account: 'owner' }, tokens: { accessToken: 'fixture-user-token', expiresAt: Date.now() + 1000000 },
    hostedGrants: [{ origin: 'https://example.test', subpath: '/app/' }] };

  if (pat) {
    record.authType = 'pat'; delete record.appId; delete record.clientId;
    record.installation = { id: 20, account: 'user', kind: 'pat-account' };
    record.tokens!.accessToken = 'github_pat_fixture';
  }

  let role = 'write', actions = 'write';
  const api = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    expect(new Headers(init?.headers).get('authorization')).toBe(`Bearer ${record.tokens!.accessToken}`);
    const url = String(input);

    if (pat) expect(url).not.toContain('/installations');

    if (url.endsWith('/user')) return Response.json({ id: 20, login: 'user' });

    if (pat && url.includes('/user/repos?')) return Response.json([{ full_name: 'owner/runtime', private: true, default_branch: 'main' }]);

    if (pat && url.endsWith('/repos/owner/runtime')) return Response.json({ full_name: 'owner/runtime', permissions: { push: role === 'write' } });

    if (url.includes('/user/installations?')) return Response.json({ installations: [{ id: 10, app_id: 30, account: { login: 'owner' }, permissions: { actions } }] });

    if (url.includes('/user/installations/10/repositories?')) return Response.json({ repositories: [{ full_name: 'owner/runtime', private: true, default_branch: 'main' }] });

    if (url.endsWith('/collaborators/user/permission')) return Response.json({ permission: role });

    throw Error('Unexpected fixture API');
  });
  const invoke = vi.fn(async () => ({ workflows: [] }));
  const store = { async all() { return [structuredClone(record)]; }, async get() { return structuredClone(record); }, async put() {}, async remove() {} };
  const broker = new Connections(store, api as typeof fetch, Date.now, () => crypto.randomUUID(), ms => AbortSignal.timeout(ms), undefined, undefined, undefined,
    { repository: 'owner/runtime', invoke, ...(pat && configured ? { policy: { endpoint: 'https://service.example/v1/workflow', repository: 'owner/runtime', workspace: 'test', appId: 30, installationId: 10, members: [20], source: { member: 'source', repository: 'owner/source', branch: 'main' } } } : {}) });

  return { broker, invoke, api, role(value: string) { role = value; }, actions(value: string) { actions = value; } };
}

test.each([false, true])('UI and in-browser Pi reach the canonical service; PAT=%s', async pat => {
  const f = fixture(pat);
  const send = (request: unknown) => f.broker.handleHosted('https://example.test/app/pi', request);

  if (pat) expect(await send({ operation: 'workflowScope' })).toEqual(scope);

  expect(await send({ operation: 'workflowCapability', ...scope, tool: 'workflow_list', input: { workspace: 'test' } })).toEqual({ workflows: [] });
  const projection = canonicalWorkflowPiTools(send as any, async () => scope);
  const tool = projection.tools.find(tool => tool.name === 'workflow_list')!;
  const result = await tool.execute('call', { workspace: 'test' });

  expect(result.isError).toBe(false);
  expect(f.invoke).toHaveBeenCalledTimes(2);
  expect(f.invoke.mock.calls[0].slice(0, 2)).toMatchObject([{ tool: 'workflow_list' }, { actor: 'github:20', installationId: 10, role: 'write' }]);
  projection.dispose();
});

test('PAT workflow requests require configured policy and recheck identity, workspace and role', async () => {
  const request = { operation: 'workflowCapability', ...scope, tool: 'workflow_list', input: { workspace: 'test' } };
  const f = fixture(true), send = (value: unknown) => f.broker.handleHosted('https://example.test/app/', value);

  for (const patch of [{ userId: 21 }, { installationId: 20 }, { workspace: 'foreign' }]) await expect(send({ ...request, ...patch })).rejects.toThrow('Configured workflow workspace denied');
  f.role('read'); await expect(send(request)).rejects.toThrow('repository write access');
  await expect(f.broker.handleHosted('https://example.test/foreign/', request)).rejects.toThrow('approved');
  expect(f.invoke).not.toHaveBeenCalled();
  const unconfigured = fixture(true, false);

  await expect(unconfigured.broker.handleHosted('https://example.test/app/', request)).rejects.toThrow('configured service workspace');
  expect(unconfigured.invoke).not.toHaveBeenCalled();
});

test('broker denies actor, installation, origin and installation Actions grants before service', async () => {
  const f = fixture(), request = { operation: 'workflowCapability', ...scope, tool: 'workflow_list', input: { workspace: 'test' } };

  for (const patch of [{ userId: 21 }, { installationId: 11 }]) await expect(f.broker.handleHosted('https://example.test/app/', { ...request, ...patch })).rejects.toThrow('changed');
  await expect(f.broker.handleHosted('https://example.test/foreign/', request)).rejects.toThrow('approved');
  f.actions('read');
  await expect(f.broker.handleHosted('https://example.test/app/', request)).rejects.toThrow('Actions write');
  expect(f.invoke).not.toHaveBeenCalled();
});

test('native canonical adapter preserves scope, origin, identity and grant denials', async () => {
  const f = fixture(), native = new MobileGitHub(f.broker);
  const request = { operation: 'workflowCapability', ...scope, tool: 'workflow_list', input: { workspace: 'test' } };

  for (const patch of [{ userId: 21 }, { installationId: 11 }]) {
    await expect(native.hosted('https://example.test/app/', { ...request, ...patch }, () => true)).rejects.toThrow();
  }

  await expect(native.hosted('https://example.test/foreign/', request, () => true)).rejects.toThrow();
  await expect(native.hosted('https://example.test/foreign/', { operation: 'workflowScope' }, () => true)).rejects.toThrow();
  f.actions('read');
  await expect(native.hosted('https://example.test/app/', request, () => true)).rejects.toThrow();
  await expect(native.hosted('https://example.test/app/', request, () => false)).rejects.toThrow();
  expect(f.invoke).not.toHaveBeenCalled();
});

test('repository user role constrains App installation grants', async () => {
  const f = fixture();

  f.role('read');
  await expect(f.broker.handleHosted('https://example.test/app/', { operation: 'workflowCapability', ...scope, tool: 'workflow_run', input: { workspace: 'test', key: 'key', workflow: 'development', input: {} } })).rejects.toThrow('write role');
  expect(f.invoke).not.toHaveBeenCalled();
});

test('canonical handlers reject widened input and workspace rather than copying schemas', async () => {
  const service = { repository: 'owner/runtime', invoke: vi.fn() };
  const principal = { actor: 'github:20', installationId: 10, repository: service.repository, workspace: 'test', role: 'write' as const, actions: 'write' as const };
  const request = { operation: 'workflowCapability' as const, ...scope, tool: 'workflow_list' as const, input: { workspace: 'other' } };

  await expect(invokeCanonicalWorkflow(request, principal, service, new AbortController().signal)).rejects.toThrow('workspace');
  await expect(invokeCanonicalWorkflow({ ...request, input: { workspace: 'test', actor: 'admin' } }, principal, service, new AbortController().signal)).rejects.toThrow();
  expect(service.invoke).not.toHaveBeenCalled();
});

test('browser/workerd canonical bridge and Pi registration bundle with zero external imports', async () => {
  const result = await build({ entryPoints: ['src/workflow-canonical.ts', 'hosted/workflow-canonical-pi.ts'], outdir: '/unused', write: false,
    bundle: true, platform: 'browser', conditions: ['browser', 'workerd'], format: 'esm', metafile: true,
    plugins: [{ name: 'unused-devframe-hash', setup(builder) { builder.onResolve({ filter: /^node:crypto$/ }, () => ({ path: 'node:crypto', external: true, sideEffects: false })); } }] });

  expect(Object.values(result.metafile!.outputs).flatMap(output => output.imports.filter(item => item.external))).toEqual([]);
  expect(result.outputFiles.every(file => !file.text.includes('fixture-user-token'))).toBe(true);
});
