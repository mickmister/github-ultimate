import { test, expect } from '@playwright/test';
import { build } from 'esbuild';
import { createServer, type Server } from 'node:http';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, extname } from 'node:path';
import { buildWorkflowWorker } from '../../scripts/build-workflow-worker.mjs';
import { portableDevframePlugin, assertPortableDevframeBundle } from '../../scripts/portable-devframe.mjs';
import { genericWorkflowFixture } from '../pi-web/generic-workflow-fixture';

let server: Server, url: string;

test.use({ trace: 'off', screenshot: 'off', video: 'off' });
test.beforeAll(async ({}, info) => {
  const root = resolve('test-results/workflow-fixture', info.project.name);

  await mkdir(root, { recursive: true });
  const worker = await buildWorkflowWorker(root);
  const client = await build({ entryPoints: ['tests/fixtures/workflow-client.ts'], outfile: `${root}/client.js`, bundle: true, format: 'esm', platform: 'browser', define: worker.define, plugins: [portableDevframePlugin], metafile: true });

  assertPortableDevframeBundle(client, { allowPiProviderEnv: true });
  await writeFile(`${root}/index.html`, '<!doctype html><script type="module" src="./client.js"></script>');
  server = createServer(async (request, response) => {
    const file = resolve(root, new URL(request.url!, 'http://localhost').pathname.slice(1) || 'index.html');

    if (!file.startsWith(root + '/')) { response.writeHead(404).end();

      return; }

    try { response.setHeader('Content-Type', ({ '.js': 'text/javascript', '.html': 'text/html' } as Record<string, string>)[extname(file)] ?? 'application/octet-stream'); response.end(await readFile(file)); }
    catch { response.writeHead(404).end(); }
  });
  await new Promise<void>(ok => server.listen(0, '127.0.0.1', ok)); url = `http://127.0.0.1:${(server.address() as any).port}/`;
});
test.afterAll(async () => { server?.closeAllConnections();

  if (server) await new Promise<void>(ok => server.close(() => ok())); });

// Canonical direct tools replace retired methodology-specific codemode APIs.
// All seven failure/recovery scenarios still cross the actual service authority.
for (const mode of ['normal', 'script-failure', 'checkpoint-failure', 'second-device', 'stale-device', 'lost-reply', 'late-receipt'] as const) test(`real Pi canonical service admission survives restore: ${mode}`, async ({ page }) => {
  const host = genericWorkflowFixture(url);
  let broker = host.broker;

  await page.exposeFunction('workflowHost', (input: unknown) => broker.handleHosted(url, input));
  await page.goto(url); await page.waitForFunction(() => !!window.workflowExperiment);
  const input = { workspace: host.workspace, key: 'browser-recovery', workflow: 'development', input: { task: 'Fix source', repos: ['source'] } };
  const code = JSON.stringify({ name: 'workflow_run', input });

  if (mode === 'checkpoint-failure') await page.evaluate(() => window.workflowExperiment.failReceiptSave());

  if (mode === 'lost-reply') await page.evaluate(() => window.workflowExperiment.loseLaunchReply());

  if (mode === 'late-receipt') await page.evaluate(() => window.workflowExperiment.holdLaunchReply());

  const running = page.evaluate(code => window.workflowExperiment.run(code), code);

  if (mode === 'late-receipt') {
    await expect.poll(() => page.evaluate(() => window.workflowExperiment.launchPending())).toBe(true);
    await page.evaluate(() => { window.workflowExperiment.stop(); window.workflowExperiment.releaseLaunchReply(); });
  }

  const first = await running;

  expect(first.journaled).toBe(true); expect(host.posts()).toBe(1);
  expect(JSON.stringify(first)).not.toMatch(/ghu_fixture|private-github-secret/);

  if (mode === 'checkpoint-failure') {
    expect(first.snapshot).toMatchObject({ phase: 'idle', dirty: true });
    expect(first.snapshot.saveError).toContain('Storage offline');
    await page.evaluate(() => window.workflowExperiment.retrySave());
  } else if (mode === 'late-receipt') {
    expect(first.snapshot.phase).toBe('interrupted');
    expect(first.journaled).toBe(true);
  } else {
    expect(first.snapshot.error).toBeUndefined();
    expect(first.checkpoint.messages.some(m => m.role === 'toolResult')).toBe(true);
  }

  if (mode === 'script-failure') {
    const failed = await page.evaluate(() => window.workflowExperiment.run(JSON.stringify({ name: 'codemode', input: { code: 'throw Error("After launch failure")' } })));

    expect(JSON.stringify(failed.checkpoint.messages)).toContain('After launch failure');
    expect(host.posts()).toBe(1);
  }

  if (mode === 'stale-device') await page.evaluate(() => window.workflowExperiment.restoreOldest());
  else await page.evaluate(() => window.workflowExperiment.restore());

  // Restoring a pending or settled history must never dispatch automatically.
  expect(host.posts()).toBe(1);

  // Explicit retry of the SAME canonical key reconciles actual durable authority,
  // including uncertain reply, stale local history and a fresh connection instance.
  if (mode === 'second-device') {
    broker = host.reconnect();
  }

  const retried = await page.evaluate(code => window.workflowExperiment.run(code), code);
  const tool = retried.checkpoint.messages.filter(m => m.role === 'toolResult').at(-1)!;
  const receipt = JSON.parse(tool.content.map((part: any) => part.text ?? '').join(''));

  expect(receipt.resolved.intent.key).toBe(input.key); expect(receipt.state).toBe('dispatching');
  expect(host.posts()).toBe(1);
  const status = await page.evaluate(code => window.workflowExperiment.run(code), JSON.stringify({ name: 'workflow_status', input: { id: receipt.id } }));

  expect(JSON.stringify(status.checkpoint.messages.filter(m => m.role === 'toolResult').at(-1))).toContain(receipt.id);

  if (mode === 'normal') {
    const denied = await page.evaluate(code => window.workflowExperiment.run(code), JSON.stringify({ name: 'workflow_run', input: { ...input, workspace: 'foreign' } }));

    expect(JSON.stringify(denied.checkpoint.messages.filter(m => m.role === 'toolResult').at(-1))).toContain('Capability failed');
    expect(host.posts()).toBe(1);
  }
});
