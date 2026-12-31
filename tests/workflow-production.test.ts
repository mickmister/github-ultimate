import { expect, test } from 'vitest';
import { chromium } from '@playwright/test';
import { build } from 'esbuild';
import { Connections, type ConnectionRecord } from '../src/connections';
import { createWorkflowService } from '../src/workflow-service';
import { workflowActions } from '../hosted/workflow-actions';
import { piWorkflowTools } from '../hosted/pi-workflow-tools';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
// Explicit private actual-service bundle; no sibling checkout or search fallback.
// @ts-expect-error private generated Node test artifact, provenance checked below
import { actionsService, AdmissionAuthority, decodeRecord, encodeRecord } from '../vendor/workflow-service-conformance.mjs';

const artifact = new URL('../vendor/workflow-service-conformance.mjs', import.meta.url);
const provenance = JSON.parse(readFileSync(new URL('../vendor/workflow-service-conformance.mjs.provenance.json', import.meta.url), 'utf8'));

expect(createHash('sha256').update(readFileSync(artifact)).digest('hex')).toBe(provenance.sha256);

export async function productionWorkflowWitness(rendered: boolean, pat = false) {
  const commit = 'a'.repeat(40), id = '12345678-1234-4234-8234-123456789abc';
  const runtime = { repository: 'owner/runtime', commit, path: '.github/workflows/workflow-dogfood.yml' };
  const profile: any = { execution: { version: 1, workspace: 'test', runtime, definition: { ...runtime, path: 'agent-workflows/development/workflow.yml' }, github: { installationId: 10 } },
    origins: ['https://example.test'], appId: 30, dispatchBranch: 'runtime', members: ['20'], source: { member: 'source', repository: 'owner/source', branch: 'main', effects: ['read', 'edit', 'check', 'publish'] } };
  const rows = new Map<string, any>(); let version = 0, dispatches = 0, resolves = 0, role = 'write', actions = 'write';
  const authority = new AdmissionAuthority({ async read(key: string) { return structuredClone(rows.get(key) ?? null); }, async replace(key: string, expected: string | null, value: any) {
    if ((rows.get(key)?.version ?? null) !== expected) return null;

    const row = { version: String(++version), value: decodeRecord(encodeRecord(value)) };

      rows.set(key, row);

      return structuredClone(row);
  } });

  const external: typeof fetch = async (url, init) => {
    expect(new Headers(init?.headers).get('authorization')).toBe(pat ? 'Bearer github_pat_fixture' : 'Bearer ghu_fixture');
    const path = new URL(String(url)).pathname;

    if (pat) expect(path).not.toContain('/installations');

    if (path === '/user') return Response.json({ id: 20, login: 'user' });

    if (pat && path === '/user/repos') return Response.json(['runtime', 'source'].map(name => ({ full_name: `owner/${name}`, private: true, default_branch: 'main' })));

    if (pat && /^\/repos\/owner\/(runtime|source)$/.test(path)) return Response.json({ full_name: path.slice('/repos/'.length), permissions: { push: role === 'write' } });

    if (pat && path.endsWith('/actions/workflows')) return Response.json({ workflows: [] });

    if (path === '/user/installations') return Response.json({ installations: [{ id: 10, app_id: 30, account: { login: 'owner' }, permissions: { actions } }] });

    if (path.endsWith('/repositories')) return Response.json({ repositories: ['runtime', 'source'].map(name => ({ full_name: `owner/${name}`, private: true, default_branch: 'main' })) });

    if (path.endsWith('/permission')) return Response.json({ permission: role });

    if (path.endsWith('/heads/runtime')) return Response.json({ object: { sha: commit } });

    if (path.endsWith('/heads/main')) { resolves++;

      return Response.json({ object: { sha: 'b'.repeat(40) } }); }

    if (path.endsWith('/dispatches')) { if (actions !== 'write') return Response.json({}, { status: 403 });

      dispatches++;

      return new Response(null, { status: 204 }); }

    throw Error(`Unexpected route ${path}`);
  };

  const handler = actionsService(profile, authority, external);
  let loseAck = true;

  const transport: typeof fetch = async (url, init) => {
    expect(String(url)).toBe('https://service.example/v1/workflow');
    expect(init?.redirect).toBe('error');
    const body = JSON.parse(String(init?.body));

    expect(body).not.toHaveProperty('principal');
    const response = await handler(new Request(url, init));

    if (body.tool === 'workflow_run' && loseAck) { loseAck = false;

      throw Error('Deterministic lost transport ACK'); }

    return response;
  };

  const service = createWorkflowService({ endpoint: 'https://service.example/v1/workflow', repository: 'owner/runtime', workspace: 'test', appId: 30, installationId: 10, members: [20], source: { member: 'source', repository: 'owner/source', branch: 'main' } }, transport);
  const record: ConnectionRecord = { id, name: 'App', appId: 30, clientId: 'client', user: { login: 'user', id: 20 }, installation: { id: 10, account: 'owner' }, tokens: { accessToken: 'ghu_fixture', expiresAt: Date.now() + 1e6 }, hostedGrants: [{ origin: 'https://example.test', subpath: '/app/' }] };

  if (pat) {
    record.authType = 'pat'; delete record.appId; delete record.clientId;
    record.installation = { id: 20, account: 'user', kind: 'pat-account' };
    record.tokens!.accessToken = 'github_pat_fixture';
  }

  let revoked = false;
  const store = { async all() { return revoked ? [] : [structuredClone(record)]; }, async get() { return structuredClone(record); }, async put() {}, async remove() {} };
  const broker = new Connections(store, external, Date.now, () => crypto.randomUUID(), ms => AbortSignal.timeout(ms), undefined, undefined, undefined, service);
  const send = (request: any) => broker.handleHosted('https://example.test/app/pi', request);
  const scope: any = await send({ operation: 'workflowScope' });
  const input = { workspace: 'test', key: 'same-key', workflow: 'development', input: { task: 'bounded edit', repos: ['source'] } };
  let ui: any;

  if (rendered) {
  const bundle = await build({ entryPoints: ['pi-web/client/chat/CanonicalWorkflow.test-entry.tsx'], bundle: true, write: false, platform: 'browser', format: 'iife', jsx: 'automatic', alias: { react: './pi-web/client/node_modules/react', 'react-dom': './pi-web/client/node_modules/react-dom' }, define: { 'process.env.NODE_ENV': '"production"', 'process.env.NEXT_PUBLIC_BASE_PATH': '""', 'process.env.NEXT_PUBLIC_APP_VERSION': '"test"' } });
  const browser = await chromium.launch({ channel: 'chrome', args: ['--no-sandbox'] });

  try {
    const page = await browser.newPage();

      page.setDefaultTimeout(7000);
    page.on('pageerror', error => console.error('Rendered UI error:', error.message));
    await page.exposeFunction('canonicalAction', async (tool: any, args: any) => { const result = await workflowActions(send as any)(tool, args);

        if (tool === 'workflow_run') ui = result;

        return result; });
    await page.route('https://ui.test/**', route => route.fulfill({ contentType: new URL(route.request().url()).pathname.endsWith('.js') ? 'text/javascript' : 'text/html', body: new URL(route.request().url()).pathname.endsWith('.js') ? 'window.piWebExtension={protocolVersion:2,workflowAction:window.canonicalAction};' : '<div id="root"></div>' }));
    await page.goto('https://ui.test/'); await page.addScriptTag({ content: bundle.outputFiles[0].text });
    await page.getByText('Run development workflow').click();
    await page.getByLabel('Configured workspace').fill('test'); await page.getByLabel('Source member', { exact: true }).fill('typo'); await page.getByLabel('Task', { exact: true }).fill('bounded edit');
    await page.getByRole('button', { name: 'Run workflow', exact: true }).click();
    await page.getByRole('alert').waitFor();
    expect(await page.getByRole('alert').innerText()).toContain('No launch attempted');
    expect(rows.size).toBe(0); expect(dispatches).toBe(0);
    expect(await page.locator('textarea').isEnabled()).toBe(true);
    await page.getByLabel('Source member', { exact: true }).fill('source');
    await page.getByRole('button', { name: 'Run workflow', exact: true }).click();
    await expect.poll(() => page.getByRole('alert').innerText()).toContain('Original key retained');
    expect(await page.getByRole('button', { name: 'Begin new task' }).count()).toBe(0);
    const originalKey = await page.locator('code').innerText();

    await page.getByRole('button', { name: 'Retry same workflow' }).click();
    await page.getByLabel('Workflow receipt', { exact: true }).waitFor().catch(async error => { console.error(await page.locator('body').innerText());

        throw error; });
    const receipt = JSON.parse(await page.getByLabel('Workflow receipt', { exact: true }).innerText());

    input.key = receipt.resolved.intent.key; expect(input.key).toBe(originalKey);
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.locator('textarea').inputValue()).toBe('bounded edit');
    expect(await page.locator('code').innerText()).toBe(originalKey);
    await page.getByRole('button', { name: 'Refresh workflow status' }).click();
    await page.getByRole('button', { name: 'View workflow evidence' }).click();
    await page.getByLabel('Workflow evidence', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Retry same workflow' }).click();
    await expect.poll(() => page.getByRole('button', { name: 'Retry same workflow' }).isEnabled()).toBe(true);
    const originalReceipt = ui;
    const current = await authority.records.read(String(receipt.id));

    await authority.update(current, { receipt: { ...current.value.receipt, state: 'completed' } });
    await page.getByRole('button', { name: 'Refresh workflow status' }).click();
    await page.getByRole('button', { name: 'Begin new task' }).click();
    const previous = JSON.parse(await page.getByLabel('Previous workflow receipt', { exact: true }).innerText());

    expect(previous.id).toBe(receipt.id); expect(previous.state).toBe('completed');
    expect(await page.getByLabel('Previous workflow evidence', { exact: true }).innerText()).toContain(receipt.id);
    expect(await page.getByLabel('Previous workflow intent', { exact: true }).innerText()).toContain('bounded edit');
    await page.locator('textarea').fill('deliberately new task');
    await page.getByRole('button', { name: 'Run workflow', exact: true }).click();
    await page.getByLabel('Workflow receipt', { exact: true }).waitFor();
    const next = JSON.parse(await page.getByLabel('Workflow receipt', { exact: true }).innerText());

    expect(next.resolved.intent.key).not.toBe(originalKey); expect(next.id).not.toBe(receipt.id);
    expect(JSON.parse(await page.getByLabel('Previous workflow receipt', { exact: true }).innerText()).id).toBe(receipt.id);
    ui = originalReceipt;
  } finally { await browser.close(); }
  } else { loseAck = false; ui = await workflowActions(send as any)('workflow_run', input); }

  // Actual production registration, without optional canonicalScope injection.
  const tools = piWorkflowTools(send as any, async () => undefined);
  const run = tools.find(tool => tool.name === 'workflow_run')!;
  const result = await run.execute('pi-call', input, new AbortController().signal);

  expect(result.isError).toBe(false); expect(JSON.stringify(result)).toContain(ui.id);
  expect(dispatches).toBe(rendered ? 2 : 1); expect(resolves).toBe(rendered ? 4 : 1);
  for (const patch of [{ workspace: 'foreign' }, { installationId: 11 }, { userId: 21 }]) await expect(send({ operation: 'workflowCapability', ...scope, ...patch, tool: 'workflow_run', input })).rejects.toThrow();
  await expect(send({ operation: 'workflowCapability', ...scope, tool: 'workflow_run', input: { ...input, input: { ...input.input, branch: 'foreign' } } })).rejects.toThrow();
  role = 'read'; await expect(send({ operation: 'workflowCapability', ...scope, tool: 'workflow_run', input })).rejects.toThrow(); role = 'write';
  actions = 'read'; await expect(send({ operation: 'workflowCapability', ...scope, tool: 'workflow_run', input: pat ? { ...input, key: 'denied-actions-write' } : input })).rejects.toThrow(); actions = 'write';
  profile.members = []; await expect(send({ operation: 'workflowCapability', ...scope, tool: 'workflow_run', input })).rejects.toThrow();
  revoked = true; await expect(send({ operation: 'workflowScope' })).rejects.toThrow();
  expect(dispatches).toBe(rendered ? 2 : 1);
}

test.each([false, true])('production broker + Pi reach actual pinned authenticated service and deny scope revocation; PAT=%s', pat => productionWorkflowWitness(false, pat), 30000);
