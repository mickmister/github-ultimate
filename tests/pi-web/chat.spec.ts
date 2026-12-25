import { test, expect } from '@playwright/test';
import { createServer, type Server } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { nativeFixture, remoteFixture } from './native-fixture';
import { previewFixture } from './preview-fixture';
import { previewDirectory } from '../../src/preview-directory';
import { beadsRuntime } from './beads-runtime';
import { workflowFixture } from './workflow-fixture';
import {genericWorkflowFixture} from './generic-workflow-fixture';
import { parquetReadObjects } from 'hyparquet';

const root = resolve('hosted-dist/pi-web');

test.use({ video: process.env.PI_WEB_CAPTURE_VIDEO ? 'on' : 'off' });
let server: Server, origin: string, base: string;
const types: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.txt': 'text/plain' };

test.beforeAll(async () => {
  if (process.env.PI_WEB_PUBLIC_URL) {
    const url = new URL(process.env.PI_WEB_PUBLIC_URL);

    origin = url.origin; base = url.pathname;
    const response = await fetch(`${origin}${base}build.json`);

    expect(response.ok).toBe(true);
    const metadata = await response.json();

    expect(metadata.demo).toBe(false);

    if (process.env.PI_WEB_PUBLIC_SHA) expect(metadata.sha).toBe(process.env.PI_WEB_PUBLIC_SHA);

    return;
  }

  base = JSON.parse(await readFile(resolve(root, 'build.json'), 'utf8')).basePath;
  server = createServer(async (request, response) => {
    const pathname = decodeURIComponent(new URL(request.url!, 'http://localhost').pathname), filePath = resolve(root, pathname.slice(base.length));

    if (!pathname.startsWith(base) || filePath !== root && !filePath.startsWith(root + sep)) { response.writeHead(404).end();

      return; }

    try { const file = (await stat(filePath)).isDirectory() ? resolve(filePath, 'index.html') : filePath;

      response.writeHead(200, { 'Content-Type': types[extname(file)] ?? 'application/octet-stream' }); response.end(await readFile(file)); }
    catch { response.writeHead(404).end(); }
  });
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done)); origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
test.afterAll(async () => { if (server) await new Promise<void>(done => server.close(() => done())); });

for (const [width, height] of [[390, 844], [844, 390], [768, 1024], [1024, 768], [1440, 900], [900, 1440]]) test(`${width}x${height}: client startup diagnostics collect before interaction and export a private exact S3 URL without a conversation`, async ({ page }) => {
  const remote = remoteFixture(), fixture = await nativeFixture(page, `${origin}${base}`, remote);

  try {
    await page.setViewportSize({ width, height }); await page.goto(`${origin}${base}`);
    await expect.poll(() => page.evaluate(() => window.piClientTelemetry?.data().resourceSpans[0].scopeSpans[0].spans.map(span => span.name))).toContain('client.connections.s3');
    expect(remote.objects.size).toBe(0); expect(remote.requests).toHaveLength(0);
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await expect(page.getByRole('button', { name: /Start collecting/ })).toHaveCount(0);
    await page.getByRole('button', { name: 'Upload diagnostics to S3', exact: true }).click();
    const field = page.getByRole('textbox', { name: 'S3 diagnostics URL', exact: true });

    await expect(field).toBeVisible();
    const url = new URL(await field.inputValue()), key = decodeURIComponent(url.pathname.slice('/chats/'.length));

    expect(url.hostname).toBe('s3.us-west-004.backblazeb2.com');
    const object = remote.objects.get(key)!;

    expect(url.searchParams.get('versionId')).toBe(object.version);
    const rows = await parquetReadObjects({ file: object.bytes!.buffer });
    const names = rows.map(row => row.name);

    expect(names).toEqual(expect.arrayContaining(['client.page.batch', 'client.page.initialize', 'client.runtime.load', 'client.connections.inference', 'client.connections.s3', 'client.preferences.restore']));
    expect(JSON.stringify(rows, (_key, value) => typeof value === 'bigint' ? String(value) : value)).not.toMatch(/private-fixture-secret|private-s3-secret|private-key/);
    expect(remote.requests).toHaveLength(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.setViewportSize({ width: height, height: width }); await expect(field).toHaveValue(url.href);
    await page.getByRole('button', { name: 'Clear diagnostics', exact: true }).click(); await expect(field).toHaveCount(0);
  } finally { fixture.dispose(); }
});

test.describe('background source loading', () => {
  test('source progress stays visible while stalled preloading permits agent interaction', async ({ page }, testInfo) => {
    let armed = false, entered = false, release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const source = `${origin}${base}`, previews = previewFixture(source), original = previews.host.hosted.bind(previews.host);

    previews.host.hosted = async (...args) => {
      const input = args[1];

      if (armed && input && typeof input === 'object' && 'operation' in input && input.operation === 'connections') { entered = true; await gate; }

      return original(...args);
    };

    const remote = remoteFixture(), fixture = await nativeFixture(page, source, remote, previews.host);

    try {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto(fixture.url);
      await expect(page.getByRole('button', { name: 'New conversation', exact: true })).toBeEnabled();
      armed = true;
      await page.getByRole('button', { name: 'New conversation', exact: true }).click();
      await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Reply while source loading is stalled');
      await page.getByRole('button', { name: 'Send', exact: true }).click();
      await expect(page.getByLabel('Source cache status')).toContainText('Chat is available.');
      await expect.poll(() => entered).toBe(true);
      await page.getByText('Source loading details', { exact: true }).click();
      await expect(page.getByRole('region', { name: 'Source cache', exact: true })).toContainText('Resolving workspace manifest');
      await expect(page.getByRole('log')).toContainText('Real Pi reply 1');
      await expect(page.getByLabel('Source cache status')).toContainText('Background source cache');
      await page.screenshot({ path: testInfo.outputPath('background-source-chat-controlled-fixture.png'), fullPage: true });
      expect(remote.requests).toHaveLength(1);
    } finally { release(); fixture.dispose(); }
  });
});

test('failed diagnostics retain startup data for retry, and a stalled upload leaves inference interactive', async ({ page }) => {
  const remote = remoteFixture(), fixture = await nativeFixture(page, `${origin}${base}`, remote);

  let release = () => {};

  try {
    await page.goto(fixture.url); await page.getByRole('button', { name: 'New conversation', exact: true }).click();
    await page.getByRole('button', { name: 'Settings', exact: true }).click(); remote.setFailTelemetry(true);
    await page.getByRole('button', { name: 'Upload diagnostics to S3', exact: true }).click();
    await expect(page.getByRole('region', { name: 'Client diagnostics' })).toContainText('Diagnostics were not uploaded.');
    await expect(page.getByRole('textbox', { name: 'S3 diagnostics URL' })).toHaveCount(0);
    expect(await page.evaluate(() => window.piClientTelemetry!.snapshot().buffered)).toBeGreaterThan(0);
    // A failed immutable snapshot must survive subsequent rolling-buffer eviction.
    await page.evaluate(() => { for (let i = 0; i < 256; i++) window.piClientTelemetry!.start('client.transport.request')(); });
    remote.setFailTelemetry(false);
    const gate = new Promise<void>(resolve => { release = resolve; });

    remote.setTelemetryPause(() => gate);
    await page.getByRole('button', { name: 'Upload diagnostics to S3', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Uploading diagnostics…' })).toBeDisabled();
    await page.getByRole('button', { name: 'Close settings', exact: true }).click();
    await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Keep the agent interactive');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page.getByRole('log')).toContainText('Real Pi reply 1');
    expect(remote.requests).toHaveLength(1);
    release(); await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await expect(page.getByRole('textbox', { name: 'S3 diagnostics URL' })).toBeVisible();
    const object = [...remote.objects].find(([key]) => key.includes('/telemetry/pi-client/'))![1];
    const rows = await parquetReadObjects({ file: object.bytes!.buffer });

    expect(rows.some(row => row.name === 'client.runtime.load')).toBe(true);
    expect(JSON.stringify(rows, (_key, value) => typeof value === 'bigint' ? String(value) : value)).not.toContain('Keep the agent interactive');
  } finally { release(); fixture.dispose(); }
});

test('canonical workflow launch through actual service/native brokers survives reload without replay',async({page})=>{
  const host=genericWorkflowFixture(`${origin}${base}`),workspace=host.workspace;
  const remote=remoteFixture(undefined,undefined,undefined,{name:'workflow_run',arguments:{workspace,key:'browser-review',workflow:'development',input:{task:'Review exact candidate',repos:['source']}}});
  const fixture=await nativeFixture(page,`${origin}${base}`,remote,host.host);

  try {
    await page.goto(fixture.url);await page.getByRole('button',{name:'New conversation',exact:true}).click();
    await page.getByRole('textbox',{name:'Message',exact:true}).fill('Review through the common workflow launcher');await page.getByRole('button',{name:'Send',exact:true}).click();
    await expect(page.getByRole('status')).toHaveText('Saved to S3',{timeout:20000});await expect(page.getByRole('log')).toContainText('Real Pi reply 2');
    await page.getByRole('button',{name:/^workflow_run/}).click();
    expect(host.posts()).toBe(1);
    await expect(page.getByRole('log')).toContainText('browser-review');
    await page.reload();await expect(page.getByRole('button',{name:/^workflow_run/})).toBeVisible();await page.getByRole('button',{name:/^workflow_run/}).click();await expect(page.getByRole('log')).toContainText('browser-review');
    expect(host.posts()).toBe(1);expect(remote.requests).toHaveLength(2);
  }finally{fixture.dispose();}
});

test('a streaming agent keeps its turn and durable transcript while Runs browses another workspace', async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; }), remote = remoteFixture(() => held), fixture = await nativeFixture(page, `${origin}${base}`, remote);

  fixture.seedRun('other-workspace', 124);

  try {
    await page.setViewportSize({ width: 390, height: 844 }); await page.goto(fixture.url);
    await page.getByRole('button', { name: 'New conversation', exact: true }).click();
    await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Keep working while I inspect a run'); await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeVisible();
    const navigation = page.getByRole('navigation', { name: 'Application', exact: true });

    await navigation.getByRole('button', { name: 'Runs', exact: true }).click();
    await page.getByRole('region', { name: 'All workspace runs' }).getByLabel('Workspace', { exact: true }).selectOption('other-workspace');
    await expect(page.getByRole('region', { name: 'All workspace runs' }).getByRole('article')).toHaveCount(1);
    await page.setViewportSize({ width: 844, height: 390 }); release();
    await navigation.getByRole('button', { name: 'Agents', exact: true }).click();
    await expect(page.getByRole('log')).toContainText('Real Pi reply 1: Café 🌴'); await expect(page.getByRole('status')).toHaveText('Saved to S3');
    expect(new URL(page.url()).searchParams.get('workspace')).toBe('selected-workspace'); expect(remote.requests).toHaveLength(1);
  } finally { release(); fixture.dispose(); }
});

test('a run opens its exact workflow-created review inside Pi Web without inference or hosted-app navigation', async ({ page }) => {
  const remote = remoteFixture(), fixture = await nativeFixture(page, `${origin}${base}`, remote);
  const row = fixture.seedRun(), target = fixture.previews.document('threads/conversation/review.md', '# Retained workflow review\n\nInspect this exact delivered candidate.');
  const pin = fixture.previews.document('review-requests/exact-workflow/request.json', JSON.stringify({ kind: 'review-request', schema_version: 2, request_id: 'exact-workflow', revision_id: 'r1', workspace: fixture.previews.workspace, execution: { kind: 'development', id: row.executionId, process: row.binding.process, thread_id: 'conversation' }, thread: 'threads/conversation', title: 'Candidate review', purpose: 'Review retained delivery', question: 'Does this match the assignment?', status: 'published', change_kind: 'implemented', members: [{ kind: 'document', id: 'delivery', label: 'Delivery report', target }] }));
  const link = new URL(`${origin}${base}`);

  link.hash = `/reviews/exact-workflow?repository=owner%2Fstorage&workspace=${fixture.previews.workspace}&version=${pin.version}&snapshot=${pin.snapshot}`;
  const entry = [...remote.objects.values()].filter(value => !value.bytes).find(v => JSON.parse(v.text).executionId === row.executionId && JSON.parse(v.text).reference);
  const value = JSON.parse(entry!.text);

  value.result.reviewUrl = link.href; entry!.text = JSON.stringify(value);

  try {
    await page.goto(fixture.url); await page.getByRole('navigation', { name: 'Application', exact: true }).getByRole('button', { name: 'Runs', exact: true }).click();
    await page.getByRole('region', { name: 'All workspace runs' }).getByRole('button', { name: 'Review changes', exact: true }).click();
    await page.getByRole('button', { name: 'Review request', exact: true }).click();
    await expect(page.getByRole('region', { name: 'Workflow review request' })).toContainText('Inspect this exact delivered candidate.');
    await expect(page.getByRole('textbox', { name: 'Review feedback' })).toBeVisible();
    expect(page.url()).toContain('/pi-web/'); expect(remote.requests).toHaveLength(0);
  } finally { fixture.dispose(); }
});

for (const [width, height] of [[390, 844], [844, 390], [768, 1024], [1024, 768], [1440, 900], [900, 1440]]) test(`${width}x${height}: Runs uses the default store, scopes workspaces and retains pinned detail and the chat draft through rotation`, async ({ page }) => {
  const remote = remoteFixture(), fixture = await nativeFixture(page, `${origin}${base}`, remote);

  fixture.seedRun(); fixture.seedRun('other-workspace', 124);

  try {
    await page.setViewportSize({ width, height }); await page.goto(fixture.url);
    await page.getByRole('button', { name: 'New conversation', exact: true }).click();
    await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Keep this draft while reviewing code');
    const navigation = page.getByRole('navigation', { name: 'Application', exact: true });

    await navigation.getByRole('button', { name: 'Runs', exact: true }).click();
    const global = page.getByRole('region', { name: 'All workspace runs' });

    await expect(global.getByRole('article')).toHaveCount(2);
    await global.getByLabel('Workspace', { exact: true }).selectOption('selected-workspace');
    await expect(global.getByRole('article')).toHaveCount(1);
    await expect(global).toContainText('1 files · +2 / −1 · 1 commits');
    await global.getByRole('button', { name: 'Review changes', exact: true }).click();
    const detail = page.getByRole('region', { name: 'Run detail', exact: true });

    await expect(detail.getByLabel('Pinned source diff')).toContainText('+retained');
    await page.setViewportSize({ width: height, height: width });
    await expect(detail.getByLabel('Pinned source diff')).toContainText('+retained');
    await detail.getByText('Workflow inputs · retained validated request', { exact: true }).click();
    await expect(detail).toContainText('maxCycles');
    await navigation.getByRole('button', { name: 'Agents', exact: true }).click();
    await expect(page.getByRole('textbox', { name: 'Message', exact: true })).toHaveValue('Keep this draft while reviewing code');
    await page.getByRole('tab', { name: 'Runs', exact: true }).click();
    const local = page.getByRole('region', { name: 'Conversation runs', exact: true });

    await expect(local.getByLabel('Run scope')).toHaveValue('chat'); await expect(local).toContainText('No runs in this scope.');
    await local.getByLabel('Run scope').selectOption('workspace'); await expect(local.getByRole('article')).toHaveCount(1);
    expect(remote.requests).toHaveLength(0);
    await navigation.getByRole('button', { name: 'Runs', exact: true }).click();
    await page.reload();
    await expect(page.getByRole('region', { name: 'All workspace runs' }).getByRole('article')).toHaveCount(2);
    expect(remote.requests).toHaveLength(0);
  } finally { fixture.dispose(); }
});

test('restored conversation shows live workflow steps and elapsed time, polls without inference and stops at completion', async ({ page }) => {
  const remote = remoteFixture(), workflow = workflowFixture(`${origin}${base}`), fixture = await nativeFixture(page, `${origin}${base}`, remote, workflow.host);
  const sessionId = await fixture.seedWorkflow(workflow.execution);

  try {
    await page.clock.install();
    await page.goto(fixture.url); await page.getByRole('button', { name: /New conversation/ }).waitFor();
    await page.getByRole('button', { name: /New conversation/, exact: false }).first().waitFor();
    const url = new URL(fixture.url);

    url.searchParams.set('session', sessionId);
    await page.goto(url.href);
    const card = page.getByRole('article', { name: 'Workflow feature-work' });

    await expect(card).toContainText('2/8 steps finished'); await expect(card).toContainText('tester: running'); await expect(card).toContainText('Elapsed');
    expect(remote.requests).toHaveLength(1);
    const beforeHidden = workflow.polls();

    await page.evaluate(() => { Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' }); document.dispatchEvent(new Event('visibilitychange')); });
    await page.clock.fastForward(31000); expect(workflow.polls()).toBe(beforeHidden); await expect(card).toContainText('Status may be stale');
    await page.evaluate(() => { Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' }); document.dispatchEvent(new Event('visibilitychange')); });
    await expect.poll(workflow.polls).toBeGreaterThan(beforeHidden);
    const beforeOffline = await card.locator('time').first().getAttribute('dateTime');

    await page.context().setOffline(true); await expect(card).toContainText('Offline.');
    await page.context().setOffline(false); await expect(card).not.toContainText('Offline.');
    await expect(card.locator('time').first()).not.toHaveAttribute('dateTime', beforeOffline!);
    workflow.complete();
    // The offline-recovery read can still be settling when the clock advances.
    // Drive the next scheduled poll instead of assuming its timer is already armed.
    await expect.poll(async () => {
      for (let i = 0; i < 11; i++) { await page.clock.fastForward(1000); await new Promise(done => setTimeout(done, 30)); }

      return card.textContent();
    }).toContain('Analysis: complete');
    await expect(card).toContainText('Delivery: delivered'); await expect(card).toContainText('Analysis: complete');
    await expect(card).toContainText('8/8 steps finished');
    const polls = workflow.polls();

    await page.clock.fastForward(30000); expect(workflow.polls()).toBe(polls);
    await page.getByRole('button', { name: 'New conversation', exact: true }).click();
    await expect(page.getByRole('region', { name: 'Workflows for this conversation' })).toHaveCount(0);
    expect(remote.requests).toHaveLength(1);
  } finally { fixture.dispose(); }
});

test('delivered commit CI stays bound to its run while latest workspace CI follows new branch heads', async ({ page }) => {
  const remote = remoteFixture(), workflow = workflowFixture(`${origin}${base}`, 'pending'), fixture = await nativeFixture(page, `${origin}${base}`, remote, workflow.host);
  const sessionId = await fixture.seedWorkflow(workflow.execution);

  try {
    await page.clock.install();

    // Let the native transport finish between clock ticks; jumping over its
    // deadline while Node handles a request would manufacture transport failures.
    const advance = async (milliseconds: number) => { for (let elapsed = 0; elapsed < milliseconds; elapsed += 1000) { await page.clock.fastForward(Math.min(1000, milliseconds - elapsed)); await new Promise(done => setTimeout(done, 30)); } };

    const url = new URL(fixture.url);

    url.searchParams.set('session', sessionId); await page.goto(url.href);
    const workspace = page.getByRole('region', { name: 'Latest workspace CI' });

    await expect(workspace).toContainText('Latest workspace CI: failure');
    await workspace.locator('summary').first().click();
    await expect(workspace).toContainText('dddddddddddd');
    workflow.complete(); await advance(11000);
    const card = page.getByRole('article', { name: 'Workflow feature-work' });

    await expect(card).toContainText('Delivered commit: owner/repo · bbbbbbbbbbbb · CI: pending');
    await expect(card).toContainText('1 commits delivered by this run');
    workflow.failCi(); await advance(61000);
    await expect(card).toContainText('Delivered commit: owner/repo · bbbbbbbbbbbb · CI: failure');
    workflow.advance(); await advance(31000);
    await expect(workspace).toContainText('Latest workspace CI: success'); await expect(workspace).toContainText('eeeeeeeeeeee');
    await expect(card).toContainText('bbbbbbbbbbbb · CI: failure');
    workflow.passCi(); await advance(61000);
    await expect(card).toContainText('bbbbbbbbbbbb · CI: success');
    expect(remote.requests).toHaveLength(1);
  } finally { fixture.dispose(); }
});

test('workspace Beads initializes in the background without delaying ordinary Pi messages', async ({ page }) => {
  const remote = remoteFixture(), fixture = await nativeFixture(page, `${origin}${base}`, remote);

  await beadsRuntime(page, true);

  try {
    await page.goto(fixture.url); await page.getByRole('button', { name: 'New conversation', exact: true }).click();
    await expect.poll(() => page.evaluate(() => (window as unknown as { beadsLoads: number }).beadsLoads)).toBe(1);
    await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Reply without Beads');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page.getByRole('status')).toHaveText('Saved to S3'); expect(remote.requests).toHaveLength(1);
    await page.getByRole('tab', { name: 'Beads', exact: true }).click();
    await expect(page.getByRole('tabpanel', { name: 'Beads' })).toContainText('Loading Beads…');
    await page.getByRole('tab', { name: 'Chat', exact: true }).click();
    await expect(page.getByRole('log')).toContainText('Real Pi reply 1');
    await page.evaluate(() => (window as unknown as { releaseBeads(): void }).releaseBeads());
  } finally { fixture.dispose(); }
});

test('first codemode Beads request waits for the shared load, then results are saved before the answer', async ({ page }) => {
  const remote = remoteFixture(undefined, 'text(await tools.beads_query({operation:"show",id:"demo-1"}))'), fixture = await nativeFixture(page, `${origin}${base}`, remote);

  await beadsRuntime(page, true);

  try {
    await page.goto(fixture.url); await page.getByRole('button', { name: 'New conversation', exact: true }).click();
    await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Look up demo-1'); await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page.getByRole('button', { name: /^codemode/ })).toBeVisible();
    await page.getByRole('tab', { name: 'Beads', exact: true }).click(); await expect(page.getByRole('tabpanel', { name: 'Beads' })).toContainText('Loading Beads…');
    expect(remote.requests).toHaveLength(1);
    await page.evaluate(() => (window as unknown as { releaseBeads(): void }).releaseBeads());
    await page.getByRole('tab', { name: 'Chat', exact: true }).click(); await expect(page.getByRole('status')).toHaveText('Saved to S3');
    expect(remote.requests).toHaveLength(2); expect(JSON.stringify(remote.requests[1])).toContain('Detailed epic from the Beads tool');
    expect(await page.evaluate(() => (window as unknown as { beadsLoads: number }).beadsLoads)).toBe(1);
    await page.reload(); await expect(page.getByRole('log')).toContainText('Real Pi reply 2'); expect(remote.requests).toHaveLength(2);
  } finally { fixture.dispose(); }
});

for (const destination of ['current', 'other', 'new']) test(`Beads context to ${destination} asks for message, preserves drafts and restores references`, async ({ page }) => {
  const remote = remoteFixture(), fixture = await nativeFixture(page, `${origin}${base}`, remote);

  await beadsRuntime(page);

  try {
    await page.goto(fixture.url); await page.getByRole('button', { name: 'New conversation', exact: true }).click();
    await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Existing target'); await page.getByRole('button', { name: 'Send', exact: true }).click(); await expect(page.getByRole('status')).toHaveText('Saved to S3');
    const targetId = new URL(page.url()).searchParams.get('session')!;

    await page.getByRole('button', { name: 'New conversation', exact: true }).click();
    await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Source conversation'); await page.getByRole('button', { name: 'Send', exact: true }).click(); await expect(page.getByRole('status')).toHaveText('Saved to S3');
    await page.getByRole('textbox', { name: 'Message', exact: true }).fill('@review Keep my unsent draft');
    await page.getByRole('tab', { name: 'Beads', exact: true }).click();
    await page.getByRole('checkbox', { name: 'Select demo-1', exact: true }).check(); await page.getByRole('checkbox', { name: 'Select demo-2', exact: true }).check();
    await page.locator('.pi-bead-title').filter({ hasText: 'Improve workspace navigation' }).click({ button: 'right' });
    const actions = page.getByRole('dialog', { name: 'Beads actions', exact: true });

    await actions.getByRole('button', { name: 'Attach as Context (2)', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Attach Beads as context', exact: true });

    await expect(dialog.getByRole('combobox', { name: 'Conversation', exact: true })).toHaveValue('current');
    await expect(dialog.getByRole('button', { name: 'Send message', exact: true })).toBeDisabled();
    const checkpoints = remote.checkpoints().length;

    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click(); expect(remote.checkpoints()).toHaveLength(checkpoints);
    await page.getByRole('button', { name: 'Attach as Context (2)', exact: true }).click();
    await dialog.getByRole('combobox', { name: 'Conversation', exact: true }).selectOption(destination === 'other' ? targetId : destination);
    await dialog.getByRole('textbox', { name: 'Context message', exact: true }).fill('Compare the selected tasks');
    await dialog.getByRole('button', { name: 'Send message', exact: true }).click(); await expect(page.getByRole('status')).toHaveText('Saved to S3');
    const sent = JSON.stringify(remote.requests.at(-1));

    expect(sent).toContain('demo-1'); expect(sent).toContain('Improve workspace navigation'); expect(sent).toContain('demo-2'); expect(sent).toContain('tools.beads_query'); expect(sent).not.toContain('Detailed mobile task');

    if (destination !== 'current') { await page.getByRole('button', { name: /^Source conversation/ }).click(); }

    await expect(page.getByRole('textbox', { name: 'Message', exact: true })).toHaveValue('@review Keep my unsent draft');
    await page.reload(); expect(remote.requests).toHaveLength(3);

    if (destination === 'current') await expect(page.getByLabel('Attached Beads')).toContainText('demo-1');
  } finally { fixture.dispose(); }
});

for (const size of [{ width: 390, height: 844 }, { width: 844, height: 390 }, { width: 768, height: 1024 }, { width: 1024, height: 768 }, { width: 1440, height: 900 }, { width: 900, height: 1440 }]) test(`${size.width}x${size.height}: Beads selection, touch actions, filters and Chat draft survive view changes`, async ({ page }) => {
  const fixture = await nativeFixture(page, `${origin}${base}`, remoteFixture());

  await beadsRuntime(page);

  try {
    await page.setViewportSize(size); await page.goto(fixture.url); await page.getByRole('button', { name: 'New conversation', exact: true }).click();
    await page.getByRole('textbox', { name: 'Message', exact: true }).fill('@custom-prompt draft'); await page.getByRole('tab', { name: 'Beads', exact: true }).click();
    await page.getByRole('checkbox', { name: 'Select demo-1', exact: true }).check();
    const card = page.locator('.pi-bead-card').filter({ has: page.getByRole('checkbox', { name: 'Select demo-1', exact: true }) });

    await card.dispatchEvent('pointerdown', { pointerType: 'touch', clientX: 40, clientY: 50 });
    await card.dispatchEvent('pointermove', { pointerType: 'touch', clientX: 40, clientY: 80 });
    await page.waitForTimeout(600); // Exceed the actual long-press threshold after a scroll gesture.
    await expect(page.getByRole('dialog', { name: 'Beads actions', exact: true })).toHaveCount(0);
    await card.dispatchEvent('pointerdown', { pointerType: 'touch', clientX: 40, clientY: 50 });
    await expect(page.getByRole('dialog', { name: 'Beads actions', exact: true })).toBeVisible(); await card.dispatchEvent('pointerup', { pointerType: 'touch' });
    await page.getByRole('dialog', { name: 'Beads actions' }).getByRole('button', { name: 'Cancel', exact: true }).click();
    await page.getByRole('button', { name: 'Filters', exact: true }).click(); await page.getByRole('combobox', { name: 'Issue type', exact: true }).selectOption('epic');
    await expect(page.getByRole('checkbox', { name: 'Select demo-2', exact: true })).toHaveCount(0);
    await page.getByRole('tab', { name: 'Chat', exact: true }).click(); await expect(page.getByRole('textbox', { name: 'Message', exact: true })).toHaveValue('@custom-prompt draft');
    await page.getByRole('tab', { name: 'Beads', exact: true }).click(); await expect(page.getByRole('checkbox', { name: 'Select demo-1', exact: true })).toBeChecked();
    await page.setViewportSize({ width: size.height, height: size.width });
    await expect(page.getByRole('checkbox', { name: 'Select demo-1', exact: true })).toBeChecked();
    await expect(page.getByRole('combobox', { name: 'Issue type', exact: true })).toHaveValue('epic');
  } finally { fixture.dispose(); }
});

test('dedicated title/ID picker retains @ text and save retry preserves references without replaying inference', async ({ page }) => {
  const remote = remoteFixture(), fixture = await nativeFixture(page, `${origin}${base}`, remote);

  await beadsRuntime(page);

  try {
    await page.goto(fixture.url); await page.getByRole('button', { name: 'New conversation', exact: true }).click();
    await page.getByRole('textbox', { name: 'Message', exact: true }).fill('@review this task');
    await page.getByRole('button', { name: 'Attach Beads', exact: true }).click();
    const picker = page.getByRole('dialog', { name: 'Attach Beads', exact: true });

    await picker.getByRole('textbox', { name: 'Find Beads' }).fill('demo-2'); await expect(picker.getByRole('checkbox')).toHaveCount(1);
    await picker.getByRole('checkbox').check(); await picker.getByRole('button', { name: 'Add to message (1)' }).click();
    await expect(page.getByLabel('Beads in draft')).toContainText('Retain mobile draft');
    remote.setFailSaves(true); await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Retry session save' })).toBeVisible(); await expect(page.getByRole('log')).toContainText('Real Pi reply 1'); expect(remote.requests).toHaveLength(1);
    remote.setFailSaves(false); await page.getByRole('button', { name: 'Retry session save' }).click(); await expect(page.getByRole('status')).toHaveText('Saved to S3'); expect(remote.requests).toHaveLength(1);
    expect(remote.requests).toHaveLength(1); const sent = JSON.stringify(remote.requests[0]);

    expect(sent).toContain('@review this task'); expect(sent).toContain('demo-2'); expect(sent).toContain('tools.beads_query'); expect(sent).not.toContain('Detailed mobile task');
    await page.reload(); await expect(page.getByLabel('Attached Beads')).toContainText('demo-2'); expect(remote.requests).toHaveLength(1);
  } finally { fixture.dispose(); }
});

test('slow background saving does not block tools, another turn or switching away and back', async ({ page }) => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const remote = remoteFixture(undefined, 'text("Background tool result")'), fixture = await nativeFixture(page, `${origin}${base}`, remote);

  remote.setSavePause(() => gate);

  try {
    // Keep phase names in ordinary CI reports without capturing private native
    // payloads or enabling network traces. Steps do not extend the test deadline.
    await test.step('navigate and create draft', async () => {
      await page.goto(fixture.url); await page.getByRole('button', { name: 'New conversation', exact: true }).click();
    });
    await test.step('first tool/model turn while checkpoint PUT is paused', async () => {
      await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Keep working while S3 saves');
      await page.getByRole('button', { name: 'Send', exact: true }).click();
      await expect(page.getByRole('log')).toContainText('Real Pi reply 2');
      await expect(page.getByRole('status')).toHaveText('Saving in background…');
      expect(JSON.stringify(remote.requests[1].messages.at(-1))).toContain('Background tool result');
      expect(remote.checkpoints().filter(checkpoint => checkpoint.profile === 'pi-web-chat-1')).toHaveLength(0);
    });
    await test.step('second tool/model turn without releasing checkpoint PUT', async () => {
      await page.getByRole('textbox', { name: 'Message', exact: true }).fill('A second turn while saving');
      await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeEnabled();
      await page.getByRole('button', { name: 'Send', exact: true }).click();
      await expect(page.getByRole('log')).toContainText('Real Pi reply 4');
    });
    await test.step('switch away and back without releasing checkpoint PUT', async () => {
      await page.getByRole('button', { name: 'New conversation', exact: true }).click();
      await expect(page.getByRole('status')).toContainText('Draft');
      await page.getByRole('button', { name: /Keep working while S3 saves/ }).click();
      await expect(page.getByRole('log')).toContainText('Real Pi reply 4');
    });
    await test.step('release checkpoint PUT and await eventual durability', async () => {
      release(); await expect(page.getByRole('status')).toHaveText('Saved to S3');
    });
    await test.step('reload durable transcript without model replay', async () => {
      await page.reload(); await expect(page.getByRole('log')).toContainText('A second turn while saving');
      await expect(page.getByRole('log')).toContainText('Real Pi reply 4'); expect(remote.requests).toHaveLength(4);
    });
    await test.step('continue restored conversation and save', async () => {
      await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Continue the restored conversation');
      await page.getByRole('button', { name: 'Send', exact: true }).click();
      await expect(page.getByRole('log')).toContainText('Real Pi reply 6'); await expect(page.getByRole('status')).toHaveText('Saved to S3');
    });
    await test.step('switch durable conversation and verify exactly six inference requests', async () => {
      await page.getByRole('button', { name: 'New conversation', exact: true }).click();
      await page.getByRole('button', { name: /Keep working while S3 saves/ }).click();
      await expect(page.getByRole('log')).toContainText('Real Pi reply 6'); expect(remote.requests).toHaveLength(6);
    });
  } finally { release(); fixture.dispose(); }
});

test('named Beads filters restore and delete durably', async ({ page }) => {
  const fixture = await nativeFixture(page, `${origin}${base}`, remoteFixture());

  await beadsRuntime(page);

  try {
    await page.goto(fixture.url); await page.getByRole('tab', { name: 'Beads', exact: true }).click(); await page.getByRole('button', { name: 'Filters', exact: true }).click();
    await page.getByRole('combobox', { name: 'Issue type', exact: true }).selectOption('epic'); await page.getByRole('textbox', { name: 'Beads filter name' }).fill('Epics'); await page.getByRole('button', { name: 'Save filters', exact: true }).click();
    await expect(page.getByRole('combobox', { name: 'Saved Beads filters' })).toHaveValue('Epics'); await expect(page.getByRole('group', { name: 'Beads filters' })).toHaveAttribute('aria-busy', 'false');
    await page.reload(); await expect(page.getByRole('combobox', { name: 'Saved Beads filters' })).toHaveValue('Epics'); await page.getByRole('button', { name: 'Filters', exact: true }).click();
    await expect(page.getByRole('combobox', { name: 'Issue type', exact: true })).toHaveValue('epic'); await page.getByRole('button', { name: 'Delete saved filter', exact: true }).click();
    await expect(page.getByRole('group', { name: 'Beads filters' })).toHaveAttribute('aria-busy', 'false'); await page.reload(); await expect(page.getByRole('combobox', { name: 'Saved Beads filters' }).getByRole('option', { name: 'Epics', exact: true })).toHaveCount(0);
  } finally { fixture.dispose(); }
});

test('SDK-shaped streamed tool calls render, execute, persist and restore', async ({ page }) => {
  let release!: () => void;
  const paused = new Promise<void>(resolve => { release = resolve; });
  const remote = remoteFixture(() => paused, 'text("Tool result café")', 'Checked the tool result.'), fixture = await nativeFixture(page, `${origin}${base}`, remote), errors: string[] = [];

  page.on('pageerror', error => errors.push(error.message));

  try {
    await page.goto(fixture.url); await page.getByRole('button', { name: 'New conversation', exact: true }).click();
    await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Run a tool'); await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page.getByRole('button', { name: /^codemode/ })).toBeVisible(); release();
    await expect(page.getByRole('status')).toHaveText('Saved to S3');
    const saved = remote.checkpoints().reverse().find(checkpoint => checkpoint.phase === 'idle');

    expect(saved.messages.find((message: { role: string }) => message.role === 'assistant').content[0]).toMatchObject({ type: 'toolCall', id: 'call-render', name: 'codemode', arguments: { code: 'text("Tool result café")' } });
    expect(saved.messages.some((message: { role: string; toolCallId?: string }) => message.role === 'toolResult' && message.toolCallId === 'call-render')).toBe(true);
    expect(saved.messages.at(-1).content).toContainEqual({ type: 'thinking', thinking: 'Checked the tool result.', thinkingSignature: 'reasoning_content' });
    expect(remote.requests.map(request => request.reasoning_effort)).toEqual(['medium', 'medium']);
    await page.getByRole('button', { name: /^codemode/ }).click(); await expect(page.getByRole('log')).toContainText('Tool result café');
    await expect(page.getByRole('log')).toContainText('Real Pi reply 2');
    await page.reload(); await expect(page.getByRole('button', { name: /^codemode/ })).toBeVisible();
    await expect(page.getByRole('log')).toContainText('Tool result café'); await expect(page.getByRole('log')).toContainText('Real Pi reply 2');
    await expect(page.getByRole('log')).toContainText('Checked the tool result.'); expect(remote.requests).toHaveLength(2); expect(errors).toEqual([]);
  } finally { release(); fixture.dispose(); }
});

test('direct Devframe source tool uses real Pi and native Git brokers and survives reload without replay', async ({ page }) => {
  const host = previewFixture(`${origin}${base}`, true);
  const remote = remoteFixture(undefined, undefined, undefined, { name: 'workspace_files', arguments: { operation: 'read', source: 'github:repo', path: 'README.md' } });
  const fixture = await nativeFixture(page, `${origin}${base}`, remote, host.host);

  try {
    await page.goto(fixture.url); await page.getByRole('button', { name: 'New conversation', exact: true }).click();
    await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Inspect the source with the direct tool');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page.getByRole('status')).toHaveText('Saved to S3', { timeout: 20000 });
    await expect(page.getByRole('log')).toContainText('Real Pi reply 2');
    const registered = (remote.requests[0] as unknown as { tools: { function: { name: string } }[] }).tools.map(tool => tool.function.name);

    expect(registered).toEqual(expect.arrayContaining(['workspace_sources', 'workspace_files', 'codemode']));
    const saved = remote.checkpoints().reverse().find(checkpoint => checkpoint.phase === 'idle');
    const result = saved.messages.find((message: { role: string; toolName?: string }) => message.role === 'toolResult' && message.toolName === 'workspace_files');

    expect(JSON.stringify(result)).toContain('Pinned repository context');
    expect(JSON.stringify(result)).toContain('manifestSnapshot');
    expect(JSON.stringify(result)).not.toMatch(/private-key|private-s3-secret|private-github-secret/);
    await page.reload(); await expect(page.getByRole('button', { name: /^workspace_files/ })).toBeVisible();
    await page.getByRole('button', { name: /^workspace_files/ }).click();
    await expect(page.getByRole('log')).toContainText('Pinned repository context');
    expect(remote.requests).toHaveLength(2);
  } finally { fixture.dispose(); }
});

test('workspace context reads use real codemode and native Git/S3 brokers and survive reload with provenance', async ({ page }) => {
  const host = previewFixture(`${origin}${base}`, true);
  const remote = remoteFixture(undefined, `text(await tools.workspace_sources({}));
    text(await tools.workspace_files({operation:"read",source:"documents",path:"workspace-config.json"}));
    text(await tools.workspace_files({operation:"read",source:"github:repo",path:"README.md"}));
    text(await tools.workspace_files({operation:"search",source:"github:repo",query:"Needle"}));
    text(await tools.workspace_files({operation:"read",source:"s3:notes",path:"note.json"}));`);

  remote.objects.set(`workspace/context/${host.workspace}/note.json`, { text: JSON.stringify({ note: 'Workspace S3 context note 🌴' }), version: 'context-version-1' });
  const fixture = await nativeFixture(page, `${origin}${base}`, remote, host.host);

  try {
    await page.goto(fixture.url); await page.getByRole('button', { name: 'New conversation', exact: true }).click();
    await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Read selected workspace context');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page.getByRole('status')).toHaveText('Saved to S3', { timeout: 20000 });
    await expect(page.getByRole('log')).toContainText('Real Pi reply 2');
    await expect.poll(() => [...remote.objects.keys()].filter(key => key.includes('/telemetry/pi-agent/')).length).toBe(1);
    const trace = [...remote.objects].find(([key]) => key.includes('/telemetry/pi-agent/'))!;
     const spans = await remote.traceSpans(), tools = spans.filter(span => span.name === 'pi.agent.tool'), capabilities = spans.filter(span => span.name === 'pi.agent.capability');

     expect(trace[0]).toMatch(/\.parquet$/);
     expect(tools).toHaveLength(1); expect(capabilities).toHaveLength(5);
     expect(capabilities.every(span => span.parentSpanId === tools[0].spanId)).toBe(true);
     expect(capabilities.map(span => span.attributes.find((attribute: { key: string }) => attribute.key === 'pi.capability.name')?.value.stringValue)).toEqual(['workspace_sources', ...Array(4).fill('workspace_files')]);
    expect(spans.every((span: { status: { code: number }; startTimeUnixNano: string; endTimeUnixNano: string }) => span.status.code === 1 && BigInt(span.endTimeUnixNano) >= BigInt(span.startTimeUnixNano))).toBe(true);
     expect(JSON.stringify(spans)).not.toMatch(/private-key|private-s3-secret|Needle source line|Workspace S3 context note|Read selected workspace context/);
    const saved = remote.checkpoints().reverse().find(checkpoint => checkpoint.phase === 'idle');
    const result = JSON.stringify(saved.messages.filter((message: { role: string }) => message.role === 'toolResult').at(-1));

    expect(result).toContain('Pinned repository context'); expect(result).toContain('Needle source line');
    expect(result).toContain('manifestSnapshot'); expect(result).not.toContain('observedCommit');
    expect(result).toContain('Workspace S3 context note'); expect(result).toContain('context-version-1'); expect(result).toContain('sha256');
    expect(result).not.toMatch(/private-key|private-s3-secret|private-github-secret/);
    expect(host.calls).toContain('/graphql');
    await page.reload(); await expect(page.getByRole('button', { name: /^codemode/ })).toBeVisible();
    await page.getByRole('button', { name: /^codemode/ }).click();
    await expect(page.getByRole('log')).toContainText('Pinned repository context');
    await expect(page.getByRole('log')).toContainText('Workspace S3 context note');
    expect(remote.requests).toHaveLength(2);
  } finally { fixture.dispose(); }
});

test('failed codemode and nested capabilities produce error spans without exposing their payloads', async ({ page }) => {
  const remote = remoteFixture(undefined, 'try { await tools.workspace_files({operation:"read",source:"github:missing",path:"private-input.txt"}); } catch {} throw Error("private-sandbox-details");');
  const fixture = await nativeFixture(page, `${origin}${base}`, remote, undefined, { endpoint: 'https://fixture.r2.cloudflarestorage.com/', region: 'auto' });

  try {
    await page.goto(fixture.url); await page.getByRole('button', { name: 'New conversation', exact: true }).click();
    await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Private prompt'); await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page.getByRole('status')).toHaveText('Saved to S3');
    await expect.poll(() => [...remote.objects.keys()].filter(key => key.includes('/telemetry/pi-agent/')).length).toBe(1);
    const trace = [...remote.objects].find(([key]) => key.includes('/telemetry/pi-agent/'))!;
     const spans = await remote.traceSpans();

     expect(spans.filter(span => span.name === 'pi.agent.tool' || span.name === 'pi.agent.capability').map(span => span.status.code)).toEqual([2, 2]);
     expect(trace[0]).toMatch(/\.parquet$/);
     expect(JSON.stringify(spans)).not.toMatch(/Private prompt|private-input|private-sandbox|private-key|private-s3-secret/);
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Agent telemetry:' })).toContainText('Saved to S3');
    const before = remote.objects.size;

    await page.reload(); await expect(page.getByRole('log')).toContainText('Real Pi reply 2');
    expect(remote.objects.size).toBe(before); expect(remote.requests).toHaveLength(2);
  } finally { fixture.dispose(); }
});

test('S3 telemetry upload failure leaves the conversation saved and tools are not replayed', async ({ page }) => {
  const remote = remoteFixture(undefined, 'text("Run once")');

  remote.setFailTelemetry(true);
  const fixture = await nativeFixture(page, `${origin}${base}`, remote);

  try {
    await page.goto(fixture.url); await page.getByRole('button', { name: 'New conversation', exact: true }).click();
    await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Run once'); await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page.getByRole('status')).toHaveText('Saved to S3');
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Agent telemetry:' })).toContainText('Not uploaded');
    await page.getByRole('button', { name: 'Close settings', exact: true }).click();
    await expect(page.getByRole('status')).toHaveText('Saved to S3'); expect(remote.requests).toHaveLength(2);
    await page.reload(); await expect(page.getByRole('log')).toContainText('Real Pi reply 2');
    expect(remote.requests).toHaveLength(2); expect([...remote.objects.keys()].some(key => key.includes('/telemetry/pi-agent/'))).toBe(false);
  } finally { fixture.dispose(); }
});

test('Super Slurper B2 copies explicitly import into R2 without rewriting history or resending the interrupted turn', async ({ page }) => {
  const remote = remoteFixture(), fixture = await nativeFixture(page, `${origin}${base}`, remote, undefined, { endpoint: 'https://fixture.r2.cloudflarestorage.com/', region: 'auto' });

  try {
    const copied = await fixture.seedCopied('Copied B2 conversation', true);
    const originals = new Map(remote.objects);
    const oldStorage = [...originals.values()].filter(object => !object.bytes).map(object => JSON.parse(object.text)).find(checkpoint => checkpoint.profile === 'pi-web-chat-1').storage;

    await page.goto(`${fixture.url}&storage=${oldStorage}`);
    await expect(page.getByRole('alert').filter({ hasText: 'Configure and grant the S3 location' })).toBeVisible();
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.getByRole('combobox', { name: 'S3 storage', exact: true }).selectOption(fixture.storage.id);
    await page.getByRole('button', { name: 'Load conversations', exact: true }).click();
    await page.getByRole('button', { name: 'Close settings', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Import copied conversations', exact: true })).toBeVisible();
    expect(remote.requests).toHaveLength(1);
    await page.getByRole('button', { name: 'Import copied conversations', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Import copied conversations', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Copied B2 conversation.*messages/ })).toBeVisible();
    expect(remote.requests).toHaveLength(1);
    for (const [key, value] of originals) expect(remote.objects.get(key)).toEqual(value);
    await page.getByRole('button', { name: /Copied B2 conversation.*messages/ }).click();
    await expect(page.getByRole('log')).toContainText('Real Pi reply 1');
    await page.reload(); await expect(page.getByRole('log')).toContainText('Real Pi reply 1');
    expect(remote.requests).toHaveLength(1);
    await page.getByRole('button', { name: 'Continue interrupted turn', exact: true }).click();
    await expect(page.getByRole('status')).toHaveText('Saved to S3');
    const latest = remote.checkpoints().reverse().find(checkpoint => checkpoint.session_id === copied.snapshot().sessionId && checkpoint.phase === 'idle');

    expect(latest.messages).toHaveLength(4); expect(latest.storage).not.toBe(oldStorage);
    expect(remote.requests).toHaveLength(2);
  } finally { fixture.dispose(); }
});

test('published JavaScript links to usable first-party source maps', async ({ page }) => {
  await page.goto(`${origin}${base}`);
  const urls = await page.locator('script[src]').evaluateAll(scripts => scripts.map(script => (script as HTMLScriptElement).src));
  let checked = false;

  for (const url of urls) {
    const script = await (await page.request.get(url)).text();

    if (!script.includes('Retry display')) continue;

    const link = /sourceMappingURL=([^\s]+)/.exec(script)?.[1];

    expect(link).toBeTruthy();
    const response = await page.request.get(new URL(link!, url).href);

    expect(response.ok()).toBe(true);
    const map = await response.json();

    expect(map.version).toBe(3); expect(map.mappings.length).toBeGreaterThan(0);
    expect(map.sources.some((source: string) => source.includes('ErrorBoundary.view.tsx'))).toBe(true);
    expect(map.sourcesContent.some((source: string | null) => source?.includes('componentDidCatch'))).toBe(true); checked = true;
  }

  expect(checked).toBe(true);
  const runtime = await (await page.request.get(`${origin}${base}extension-runtime.js`)).text();
  const link = /sourceMappingURL=([^\s]+)/.exec(runtime)?.[1];

  expect(link).toBeTruthy();
  const response = await page.request.get(new URL(link!, `${origin}${base}extension-runtime.js`).href);

  expect(response.ok()).toBe(true);
  expect((await response.json()).sources.some((source: string) => source.includes('pi-chat.ts'))).toBe(true);
});

for (const action of ['stop', 'reload'] as const) test(`${action} during a tool preserves its intent without automatic replay`, async ({ page }) => {
  let release!: () => void, entered = false, armed = false;
  const pending = new Promise<void>(resolve => { release = resolve; });
  const source = `${origin}${base}`, previews = previewFixture(source), original = previews.host.hosted.bind(previews.host);

  previews.host.hosted = async (...args) => {
    const input = args[1];

    if (armed && input && typeof input === 'object' && 'operation' in input && input.operation === 'gitRefs') { entered = true; await pending; }

    return original(...args);
  };

  const remote = remoteFixture(async () => { armed = true; }, 'text(await tools.workspace_sources({}))'), fixture = await nativeFixture(page, source, remote, previews.host);

  try {
    await page.goto(fixture.url); await page.getByRole('button', { name: 'New conversation', exact: true }).click();
    await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Inspect workspace'); await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page.getByRole('button', { name: /^codemode/ })).toBeVisible();
    await expect.poll(() => entered, { timeout: 15_000, message: 'QuickJS must reach the held workspace discovery operation' }).toBe(true);

    if (action === 'stop') await page.getByRole('button', { name: 'Stop', exact: true }).click();
    else await page.reload();

    await expect(page.getByRole('button', { name: 'Continue interrupted turn', exact: true })).toBeEnabled();
    expect(remote.requests).toHaveLength(1);

    if (action === 'stop') {
      await expect.poll(() => [...remote.objects.keys()].filter(key => key.includes('/telemetry/pi-agent/')).length).toBe(1);
       const spans = await remote.traceSpans();

      expect(spans[0].attributes).toContainEqual({ key: 'pi.outcome', value: { stringValue: 'interrupted' } });
      // Cancellation now closes the held source-read span; no orphan is dropped.
      expect(spans[0].attributes).toContainEqual({ key: 'pi.dropped_spans', value: { intValue: '0' } });
       expect(spans.find(span => span.name === 'pi.agent.tool')?.attributes).toContainEqual({ key: 'pi.outcome', value: { stringValue: 'cancelled' } });
    }

    const checkpoints = remote.checkpoints();

    expect(checkpoints.some(checkpoint => checkpoint.phase === 'pending' && checkpoint.messages?.at(-1)?.content?.some?.((block: { type: string }) => block.type === 'toolCall'))).toBe(true);
    release();
    await page.reload(); await expect(page.getByRole('button', { name: 'Continue interrupted turn', exact: true })).toBeEnabled();
    expect(remote.requests).toHaveLength(1);
  } finally { release(); fixture.dispose(); }
});

for (const width of [390, 1440]) {
  test(`${width}px: Alohak workspace tabs, discreet sidebar and modal settings retain the draft`, async ({ page }) => {
  const fixture = await nativeFixture(page, `${origin}${base}`, remoteFixture());

  try {
    await page.setViewportSize({ width, height: 900 }); await page.goto(fixture.url);
    await page.getByRole('button', { name: 'New conversation', exact: true }).click();
    await expect(page.getByRole('tab')).toHaveCount(3); await expect(page.getByRole('tab', { name: 'Chat', exact: true })).toHaveAttribute('aria-selected', 'true');
    const input = page.getByRole('textbox', { name: 'Message', exact: true });

      await input.fill('Keep draft through settings');
    await expect(page.getByRole('combobox', { name: 'Inference connection' })).not.toBeVisible();
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Settings', exact: true });

      await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('combobox', { name: 'Inference connection' })).toBeVisible();
    await page.setViewportSize({ width: 900, height: width }); await expect(dialog).toBeVisible();
    await page.getByRole('button', { name: 'Close settings', exact: true }).click(); await expect(input).toHaveValue('Keep draft through settings');
    await page.getByRole('button', { name: 'Settings', exact: true }).click(); await page.keyboard.press('Escape'); await expect(dialog).not.toBeVisible();
    await expect(page.getByRole('button', { name: 'Settings', exact: true })).toBeFocused();
    await page.setViewportSize({ width, height: 900 });

    if (width < 600) await page.getByRole('button', { name: 'Conversations', exact: true }).click();

    const sidebar = page.getByRole('navigation', { name: 'Saved conversations', exact: true });

    await expect(sidebar.locator('.chat-sidebar-workspace')).toContainText('selected-workspace');
    await expect(sidebar.getByRole('combobox')).toHaveCount(0);

    for (const name of ['Refresh conversations', 'New conversation', 'Change workspace', 'Settings']) {
      await expect(sidebar.getByRole('button', { name, exact: true })).toHaveText('');
    }

    await expect(sidebar.getByRole('searchbox', { name: 'Search conversations' })).toHaveAttribute('placeholder', 'Search…');
    const home = new URL('../app/', fixture.url).href;

    await page.route(home, route => route.fulfill({ contentType: 'text/html', body: '<h1>Workspace home</h1>' }));
    await sidebar.getByRole('button', { name: 'Alohak', exact: true }).click(); await expect(page).toHaveURL(home);
  } finally { fixture.dispose(); }
  });
  test(`${width}px: workspace URL is authoritative for chooser, history, shared links and mismatched conversations`, async ({ page }) => {
  const source = `${origin}${base}`, remote = remoteFixture(), fixture = await nativeFixture(page, source, remote);

  try {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(source); await expect(page.getByRole('heading', { name: 'Choose workspace', exact: true })).toBeVisible();
    await expect(page.getByRole('log')).toHaveCount(0); await expect(page.getByRole('button', { name: 'New conversation', exact: true })).toHaveCount(0);
    await page.getByRole('combobox', { name: 'Choose workspace', exact: true }).selectOption(JSON.stringify(['owner/storage', 'selected-workspace']));
    await expect(page).toHaveURL(/workspace=selected-workspace/);
    await page.getByRole('button', { name: 'New conversation', exact: true }).click();
    await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Only in selected workspace'); await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page.getByRole('status')).toHaveText('Saved to S3'); const saved = page.url();

    await page.getByRole('button', { name: 'Change workspace', exact: true }).click();
    await page.getByRole('combobox', { name: 'Choose workspace', exact: true }).selectOption(JSON.stringify(['owner/storage', 'other-workspace']));
    await expect(page).toHaveURL(/workspace=other-workspace/); await expect(page.getByRole('log')).not.toContainText('Only in selected workspace');
    await page.getByLabel('Preview slots', { exact: true }).click();
    await expect(page.getByRole('link', { name: /Storybook/ })).toHaveAttribute('href', /workspace=other-workspace/);
    await page.goBack(); await expect(page.getByRole('heading', { name: 'Choose workspace', exact: true })).toBeVisible();
    await expect(page.getByRole('combobox', { name: 'Choose workspace', exact: true })).toBeEnabled();
    await page.goBack(); await expect(page.getByRole('log')).toContainText('Only in selected workspace');
    await page.goForward(); await expect(page.getByRole('heading', { name: 'Choose workspace', exact: true })).toBeVisible();
    await expect(page.getByRole('combobox', { name: 'Choose workspace', exact: true })).toBeEnabled();
    await page.goForward(); await expect(page).toHaveURL(/workspace=other-workspace/); await expect(page.getByRole('log')).not.toContainText('Only in selected workspace');
    const wrong = new URL(saved);

      wrong.searchParams.set('workspace', 'other-workspace'); wrong.searchParams.set('connection', crypto.randomUUID());
    await page.goto(wrong.href); await expect(page.getByRole('alert').filter({ hasText: 'belongs to workspace selected-workspace' })).toBeVisible();
    await expect(page.getByRole('log')).not.toContainText('Only in selected workspace'); expect(new URL(page.url()).searchParams.get('workspace')).toBe('other-workspace');
    await page.getByRole('button', { name: 'Open conversation in selected-workspace', exact: true }).click();
    await expect(page).toHaveURL(/workspace=selected-workspace/); await expect(page.getByRole('log')).toContainText('Only in selected workspace');
    const oldLink = new URL(saved);

      oldLink.searchParams.delete('workspace'); oldLink.searchParams.delete('repository');
    await page.goto(oldLink.href); await expect(page.getByRole('log')).toContainText('Only in selected workspace'); await expect(page).toHaveURL(/workspace=selected-workspace/);
    expect(remote.requests).toHaveLength(1);
  } finally { fixture.dispose(); }
  });
}

test('another device moving a conversation cannot silently switch the current URL scope', async ({ browser }) => {
  const context = await browser.newContext(), remote = remoteFixture();

  try {
    const left = await context.newPage(), right = await context.newPage(), source = `${origin}${base}`;
    const a = await nativeFixture(left, source, remote), b = await nativeFixture(right, source, remote);

    try {
      await left.goto(a.url); await left.getByRole('button', { name: 'New conversation', exact: true }).click();
      await left.getByRole('textbox', { name: 'Message', exact: true }).fill('Moved on another device'); await left.getByRole('button', { name: 'Send', exact: true }).click();
      await expect(left.getByRole('status')).toHaveText('Saved to S3'); await right.goto(left.url());
      await expect(right.getByRole('log')).toContainText('Moved on another device'); await right.getByRole('button', { name: 'Settings', exact: true }).click();
      await right.getByRole('combobox', { name: 'Move conversation to workspace', exact: true }).selectOption(JSON.stringify(['owner/storage', 'other-workspace']));
      await expect(right).toHaveURL(/workspace=other-workspace/); await expect(right.getByRole('status')).toHaveText('Saved to S3');
      await left.getByRole('textbox', { name: 'Message', exact: true }).fill('Retain my unsent draft');
      await left.getByRole('button', { name: 'Refresh conversations', exact: true }).click();
      await expect(left.getByRole('alert').filter({ hasText: 'belongs to workspace other-workspace' })).toBeVisible();
      expect(new URL(left.url()).searchParams.get('workspace')).toBe('selected-workspace');
      await expect(left.getByRole('log')).not.toContainText('Moved on another device');
      await expect(left.getByRole('textbox', { name: 'Message', exact: true })).toHaveValue('Retain my unsent draft');
      await left.getByRole('button', { name: 'Open conversation in other-workspace', exact: true }).click();
      await expect(left).toHaveURL(/workspace=other-workspace/); await expect(left.getByRole('log')).toContainText('Moved on another device');
      expect(remote.requests).toHaveLength(1);
    } finally { a.dispose(); b.dispose(); }
  } finally { await context.close(); }
});

for (const [name, width, height] of [['phone portrait',390,844],['phone landscape',844,390],['tablet portrait',820,1180],['tablet landscape',1180,820],['desktop portrait',1080,1440],['desktop landscape',1440,900]] as const) {
  test(`${name}: real S3 chat survives rotation and reload through the native wire protocol`, async ({ page }) => {
    const remote = remoteFixture(), fixture = await nativeFixture(page, `${origin}${base}`, remote), errors: string[] = [], api: string[] = [];

    page.on('pageerror', error => { if (error.message !== 'ResizeObserver loop completed with undelivered notifications.') errors.push(error.message); });
    page.on('request', request => { if (new URL(request.url()).pathname.startsWith('/api/')) api.push(request.url()); });
    await page.setViewportSize({ width, height }); await page.goto(fixture.url);
    const create = page.getByRole('button', { name: 'New conversation', exact: true });

    await expect(create).toBeEnabled(); await create.click();
    await expect(page.getByRole('status')).toContainText('Draft');
    expect(remote.objects.size).toBe(0); expect(new URL(page.url()).searchParams.has('session')).toBe(false);
    const input = page.getByRole('textbox', { name: 'Message', exact: true });

    await input.fill('Hello from a real session'); await input.press('Enter');
    await expect(page.getByRole('status')).toHaveText('Saved to S3');
    await expect.poll(() => remote.checkpoints().filter(value => value.profile === 'pi-web-chat-1').at(-1)?.messages.at(-1)).toMatchObject({ role: 'assistant', stopReason: 'stop', content: [{ type: 'text', text: 'Real Pi reply 1: Café 🌴' }] });
    await expect(page.getByRole('alert').filter({ hasText: /.+/ })).toHaveCount(0);
    await expect(page.getByRole('log')).toContainText('Real Pi reply 1: Café 🌴');
    await input.fill('Retain this unsent draft'); await page.setViewportSize({ width: height, height: width }); await expect(input).toHaveValue('Retain this unsent draft');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    await page.reload(); await expect(page.getByRole('log')).toContainText('Real Pi reply 1: Café 🌴');
    await expect(page.getByRole('status')).toHaveText('Saved to S3'); expect(remote.requests).toHaveLength(1);
    expect(await page.content()).not.toContain('private-fixture-secret'); expect(errors).toEqual([]); expect(api).toEqual([]); fixture.dispose();
  });
}

for (const width of [390, 1440]) {
  test(`${width}px: workspace browsing, durable creation and moves preserve pinned history and drafts`, async ({ page }) => {
    const remote = remoteFixture(), source = `${origin}${base}`, previews = previewFixture(source), fixture = await nativeFixture(page, source, remote, previews.host);

    try {
      await page.setViewportSize({ width, height: 900 });
      const url = new URL(source);

      url.searchParams.set('connection', previews.navigation.connectionId); url.searchParams.set('repository', previews.navigation.repository); url.searchParams.set('workspace', previews.workspace);
      await page.goto(url.href); await page.getByRole('button', { name: 'New conversation', exact: true }).click();
      expect(remote.objects.size).toBe(0);
      const input = page.getByRole('textbox', { name: 'Message', exact: true });

      await input.fill('Scoped conversation'); await input.press('Enter');
      await expect(page.getByRole('status')).toHaveText('Saved to S3'); await expect(page.getByRole('log')).toContainText('Real Pi reply 1');
      const pinned = new URL(page.url());

      pinned.searchParams.set('view', 'checkpoint');
      await page.reload(); await expect(page.getByRole('log')).toContainText('Scoped conversation'); expect(remote.requests).toHaveLength(1);

      if (width < 600) await page.getByRole('button', { name: 'Conversations', exact: true }).click();

      const key = JSON.stringify([previews.navigation.repository, previews.workspace]);

      await expect(page.locator('.chat-sidebar-workspace')).toContainText(previews.workspace);
      await expect(page.getByRole('button', { name: /Scoped conversation.*messages/ })).toHaveCount(1);
      await fixture.seedLegacy('Unassigned conversation');
      await page.getByRole('button', { name: 'Change workspace', exact: true }).click();
      await page.getByRole('button', { name: 'Unassigned migration inbox', exact: true }).click(); await expect(page.getByRole('button', { name: /Scoped conversation.*messages/ })).toHaveCount(0);
      await page.getByRole('button', { name: 'Refresh conversations', exact: true }).click();
      await page.getByRole('button', { name: /Unassigned conversation.*messages/ }).click();
      await expect(page.getByRole('status')).toHaveText('Saved to S3');
      await expect(input).toBeDisabled(); await expect(page.getByRole('button', { name: 'New conversation', exact: true })).toBeDisabled();
      await page.getByRole('button', { name: 'Settings', exact: true }).click();
      await page.getByRole('combobox', { name: 'Move conversation to workspace', exact: true }).selectOption(key);
      await page.getByRole('button', { name: 'Close settings', exact: true }).click();
      await expect(page.getByRole('status')).toHaveText('Saved to S3');

      if (width < 600) await page.getByRole('button', { name: 'Conversations', exact: true }).click();

      await expect(page.locator('.chat-sidebar-workspace')).toContainText(previews.workspace); await expect(page.getByRole('button', { name: /conversation.*messages/ })).toHaveCount(2);

      if (width < 600) await page.getByRole('button', { name: 'Hide conversations', exact: true }).click();

      await input.fill('Keep this unsent draft when changing workspace');

      if (width < 600) await page.getByRole('button', { name: 'Conversations', exact: true }).click();

      await page.getByRole('button', { name: 'Change workspace', exact: true }).click();
      await page.getByRole('button', { name: 'Unassigned migration inbox', exact: true }).click(); await expect(page.getByRole('button', { name: /conversation.*messages/ })).toHaveCount(0);

      if (width < 600) await page.getByRole('button', { name: 'Hide conversations', exact: true }).click();

      await expect(input).toHaveValue('Keep this unsent draft when changing workspace');
      await page.goto(pinned.href); await expect(page.getByRole('log')).toContainText('Scoped conversation'); await expect(page.getByRole('log')).not.toContainText('Unassigned conversation');
      expect(remote.requests).toHaveLength(2);
    } finally { fixture.dispose(); }
  });
}

test('independent device connections restore the same S3 conversation and preserve divergent continuations', async ({ browser }) => {
  const remote = remoteFixture(), first = await browser.newContext(), second = await browser.newContext();

  try {
    const left = await first.newPage(), right = await second.newPage();
    const a = await nativeFixture(left, `${origin}${base}`, remote), b = await nativeFixture(right, `${origin}${base}`, remote);

    expect(a.storage.id).not.toBe(b.storage.id); expect(a.inference.id).not.toBe(b.inference.id);
    await left.goto(a.url); await expect(left.getByRole('button', { name: 'New conversation' })).toBeEnabled(); await left.getByRole('button', { name: 'New conversation' }).click();
    await expect(left.getByRole('status')).toContainText('Draft'); await left.getByRole('textbox', { name: 'Message', exact: true }).fill('Start on desktop'); await left.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(left.getByRole('status')).toHaveText('Saved to S3'); await expect(left.getByRole('log')).toContainText('Real Pi reply 1');
    const link = left.url(), parent = new URL(link).searchParams.get('checkpoint');

    await right.goto(link); await expect(right.getByRole('log')).toContainText('Real Pi reply 1'); expect(remote.requests).toHaveLength(1);
    await right.getByRole('textbox', { name: 'Message', exact: true }).fill('Continue on phone'); await right.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(right.getByRole('log')).toContainText('Real Pi reply 2'); await expect(right.getByRole('status')).toHaveText('Saved to S3');
    expect(remote.requests[1].messages).toContainEqual({ role: 'assistant', content: 'Real Pi reply 1: Café 🌴' });
    await left.getByRole('textbox', { name: 'Message', exact: true }).fill('Independent desktop continuation'); await left.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(left.getByRole('log')).toContainText('Real Pi reply 3'); await expect(left.getByRole('status')).toHaveText('Saved to S3');
    const children = remote.checkpoints().filter(checkpoint => checkpoint.parent === parent);

    expect(children).toHaveLength(2); expect(new Set(children.map(child => child.branch_id)).size).toBe(2);
    const pinned = new URL(right.url());

    pinned.searchParams.set('view', 'checkpoint');
    await left.goto(pinned.href); await expect(left.getByRole('log')).toContainText('Continue on phone'); await expect(left.getByRole('log')).toContainText('Real Pi reply 2');
    a.dispose(); b.dispose();
  } finally { await first.close(); await second.close(); }
});
test('new is only a draft and the upstream-adapted sidebar shows one row per conversation', async ({ page }) => {
  const remote = remoteFixture(), fixture = await nativeFixture(page, `${origin}${base}`, remote);

  try {
    await page.goto(fixture.url);
    const create = page.getByRole('button', { name: 'New conversation', exact: true }), input = page.getByRole('textbox', { name: 'Message', exact: true });

    await expect(create).toBeEnabled(); await create.click(); await expect(input).toBeEnabled();
    await input.fill('Unsent draft'); await page.setViewportSize({ width: 390, height: 844 }); await expect(input).toHaveValue('Unsent draft');
    await page.getByRole('button', { name: 'Close conversation', exact: true }).click();
    await create.click(); await page.reload(); await expect(create).toBeEnabled();
    expect(remote.objects.size).toBe(0); expect(remote.requests).toHaveLength(0);
    expect(new URL(page.url()).searchParams.has('session')).toBe(false);
    await page.setViewportSize({ width: 1440, height: 900 }); await create.click();
    await input.fill('Canonical first conversation'); await input.press('Enter'); await expect(page.getByRole('status')).toHaveText('Saved to S3');
    const library = page.getByRole('navigation', { name: 'Saved conversations' });

    await expect(library.locator('li')).toHaveCount(1);
    const firstTurnObjects = remote.checkpoints().length;

    await input.fill('Second turn'); await input.press('Enter'); await expect(page.getByRole('log')).toContainText('Real Pi reply 2'); await expect(page.getByRole('status')).toHaveText('Saved to S3');
    await expect(library.locator('li')).toHaveCount(1); expect(remote.checkpoints().length).toBeGreaterThan(firstTurnObjects);
    const savedObjects = remote.checkpoints().length;

    await create.click(); await expect(library.locator('li')).toHaveCount(1); expect(remote.checkpoints()).toHaveLength(savedObjects);
    await library.getByRole('button', { name: /Canonical first conversation/ }).click();
    await expect(page.getByRole('log')).toContainText('Second turn'); await expect(page.getByRole('log')).toContainText('Real Pi reply 2'); expect(remote.requests).toHaveLength(2);
    await create.click(); await input.fill('Canonical second conversation'); await input.press('Enter'); await expect(page.getByRole('status')).toHaveText('Saved to S3');
    await expect(library.locator('li')).toHaveCount(2);
    await library.getByRole('searchbox', { name: 'Search conversations' }).fill('first'); await expect(library.locator('li')).toHaveCount(1);
  } finally { fixture.dispose(); }
});
test('two tabs reload and refresh the latest conversation while explicit checkpoint links stay pinned', async ({ browser }) => {
  const context = await browser.newContext(), remote = remoteFixture();
  let release!: () => void;
  const traces = new Promise<void>(resolve => { release = resolve; });

  remote.setAgentTelemetryPause(() => traces);

  try {
    const left = await context.newPage(), right = await context.newPage();
    const a = await nativeFixture(left, `${origin}${base}`, remote), b = await nativeFixture(right, `${origin}${base}`, remote);

    await left.goto(a.url); await left.getByRole('button', { name: 'New conversation', exact: true }).click();
    await left.getByRole('textbox', { name: 'Message', exact: true }).fill('Shared conversation'); await left.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(left.getByRole('status')).toHaveText('Saved to S3');
    await left.evaluate(() => { Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text: string) => { Object.assign(window, { copiedChatLink: text }); } } }); });
    await left.getByRole('button', { name: 'Copy conversation link', exact: true }).click();
    const original = new URL(await left.evaluate(() => (window as unknown as { copiedChatLink: string }).copiedChatLink));

    expect(original.searchParams.get('view')).toBe('checkpoint'); expect(new URL(left.url()).searchParams.has('view')).toBe(false);
    await right.goto(left.url()); await expect(right.getByRole('log')).toContainText('Real Pi reply 1');
    await right.getByRole('textbox', { name: 'Message', exact: true }).fill('Added in the other tab'); await right.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(right.getByRole('status')).toHaveText('Saved to S3');
    // Saved to S3 settles transcript persistence; the independent agent trace
    // may still upload. Assert that navigation writes no conversation objects.
    const secondTurnObjects = remote.checkpoints().length;

    release();
    await expect.poll(() => [...remote.objects.keys()].filter(key => key.includes('/telemetry/pi-agent/')).length).toBe(2);
    await left.reload(); await expect(left.getByRole('log')).toContainText('Added in the other tab'); await expect(left.getByRole('log')).toContainText('Real Pi reply 2');
    expect(remote.requests).toHaveLength(2); expect(remote.checkpoints()).toHaveLength(secondTurnObjects);
    const draft = left.getByRole('textbox', { name: 'Message', exact: true });

    await draft.fill('Keep my unsent draft');
    await right.getByRole('textbox', { name: 'Message', exact: true }).fill('Third turn in other tab'); await right.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(right.getByRole('status')).toHaveText('Saved to S3');
    const thirdTurnObjects = remote.checkpoints().length;

    await left.getByRole('button', { name: 'Refresh conversations', exact: true }).click();
    await expect(left.getByRole('log')).toContainText('Real Pi reply 3'); await expect(draft).toHaveValue('Keep my unsent draft');
    await left.goto(original.href); await expect(left.getByRole('log')).toContainText('Real Pi reply 1');
    await expect(left.getByRole('log')).not.toContainText('Added in the other tab');
    await left.reload(); await expect(left.getByRole('log')).toContainText('Real Pi reply 1'); await expect(left.getByRole('log')).not.toContainText('Real Pi reply 3');
    await left.getByRole('navigation', { name: 'Saved conversations' }).getByRole('button', { name: /Shared conversation/ }).click();
    await expect(left.getByRole('log')).toContainText('Real Pi reply 3'); expect(new URL(left.url()).searchParams.has('view')).toBe(false);
    expect(remote.requests).toHaveLength(3); expect(remote.checkpoints()).toHaveLength(thirdTurnObjects);
    a.dispose(); b.dispose();
  } finally { release(); await context.close(); }
});
test('build-pinned runtime bypasses stale unversioned code and the UI deduplicates repeated session rows', async ({ page }) => {
  const remote = remoteFixture(), fixture = await nativeFixture(page, `${origin}${base}`, remote);
  const scripts: string[] = [];

  await page.route('**/extension-runtime.js*', async route => {
    const url = new URL(route.request().url());

    scripts.push(url.href);

    if (!url.searchParams.has('build')) { await route.fulfill({ contentType: 'text/javascript', body: 'window.piWebExtension = { protocolVersion: 1 };' });

      return; }

    const response = await route.fetch();

    await route.fulfill({ response, body: (await response.text()) + '\nconst originalList = window.piWebExtension.list; window.piWebExtension.list = async (...args) => { const page = await originalList(...args); return { chats: page.chats.flatMap(chat => [chat, chat]) }; };' });
  });

  try {
    await page.goto(fixture.url); await expect(page.getByRole('button', { name: 'New conversation', exact: true })).toBeEnabled();
    expect(scripts).toHaveLength(1); expect(new URL(scripts[0]).searchParams.get('build')).toMatch(/^[a-f0-9]{8}$/);
    expect(await page.evaluate(() => window.piWebExtension.protocolVersion)).toBe(2);
    await page.getByRole('button', { name: 'New conversation', exact: true }).click();
    await page.getByRole('textbox', { name: 'Message', exact: true }).fill('One canonical row'); await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page.getByRole('status')).toHaveText('Saved to S3');
    await expect(page.getByRole('navigation', { name: 'Saved conversations' }).locator('li')).toHaveCount(1);
  } finally { fixture.dispose(); }
});
test('incompatible cached runtime fails explicitly instead of showing checkpoint-level rows', async ({ page }) => {
  await page.route('**/extension-runtime.js*', route => route.fulfill({ contentType: 'text/javascript', body: 'window.piWebExtension = { protocolVersion: 1 };' }));
  await page.goto(`${origin}${base}`);
  await expect(page.getByRole('alert').filter({ hasText: 'Pi Web resources are from different builds.' })).toHaveText('Pi Web resources are from different builds. Reload the page to update.');
  await expect(page.getByRole('navigation', { name: 'Saved conversations' }).locator('li')).toHaveCount(0);
});
test('provider deltas render before completion and the settled transcript restores', async ({ page }) => {
  let resume!: () => void;
  const gate = new Promise<void>(resolve => { resume = resolve; });
  const remote = remoteFixture(() => gate), fixture = await nativeFixture(page, `${origin}${base}`, remote);

  try {
    await page.goto(fixture.url); await page.getByRole('button', { name: 'New conversation', exact: true }).click();
    await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Stream visibly'); await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page.getByRole('log')).toContainText('Real Pi reply 1:');
    await expect(page.getByRole('status')).toHaveText('Working…');
    expect(JSON.parse([...remote.objects.values()].at(-1)!.text).phase).toBe('pending');
    resume();
    await expect(page.getByRole('log')).toContainText('Real Pi reply 1: Café 🌴'); await expect(page.getByRole('status')).toHaveText('Saved to S3');
    await page.reload(); await expect(page.getByRole('log')).toContainText('Real Pi reply 1: Café 🌴'); expect(remote.requests).toHaveLength(1);
  } finally { resume(); fixture.dispose(); }
});
test('production assets contain no canned file manifest and retain provenance', async ({ request }) => {
  expect((await request.get(`${origin}${base}demo-files/manifest.json`)).status()).toBe(404);
  expect((await (await request.get(`${origin}${base}build.json`)).json()).demo).toBe(false);
  expect(await (await request.get(`${origin}${base}PI_WEB_LICENSE.txt`)).text()).toContain('Copyright (c) 2026 agegr');
  expect(await (await request.get(`${origin}${base}THIRD_PARTY_LICENSES.txt`)).text()).toContain('@earendil-works/pi-agent-core@1.5.2');
});

for (const [name, width, height] of [['phone portrait',390,844],['phone landscape',844,390],['tablet portrait',820,1180],['tablet landscape',1180,820],['desktop portrait',1080,1440],['desktop landscape',1440,900]] as const) {
  test(`${name}: workspace preview slots read nugs config and open a canonical URL without losing the composer`, async ({ page }) => {
    const remote = remoteFixture(), source = `${origin}${base}`, previews = previewFixture(source), fixture = await nativeFixture(page, source, remote, previews.host);

    try {
      await page.setViewportSize({ width, height });
      const url = new URL(source);

      url.searchParams.set('connection', previews.navigation.connectionId); url.searchParams.set('repository', previews.navigation.repository); url.searchParams.set('workspace', previews.workspace);
      await page.goto(url.href); await page.getByRole('button', { name: 'New conversation', exact: true }).click();
      const draft = page.getByRole('textbox', { name: 'Message', exact: true });

      await draft.fill('Keep this draft while opening Storybook');
      expect(new URL(page.url()).searchParams.get('workspace')).toBe(previews.workspace);
      await page.getByLabel('Preview slots', { exact: true }).click();
      const link = page.getByRole('link', { name: /Storybook/ });
      const expected = `https://preview.example/owner-repo/storybook/${previewDirectory(previews.branch)}/?workspace=${previews.workspace}`;

      await expect(link).toHaveAttribute('href', expected); await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
      await page.context().route('https://preview.example/**', route => route.fulfill({ contentType: 'text/html', body: '<h1>Preview fixture</h1>' }));
      const opened = page.waitForEvent('popup');

      await link.click(); const popup = await opened;

      await expect(popup).toHaveURL(expected); expect(await popup.evaluate(() => window.opener === null)).toBe(true); await popup.close();
      await expect(draft).toHaveValue('Keep this draft while opening Storybook');
      await page.setViewportSize({ width: height, height: width });
      await expect(page.getByRole('link', { name: /Storybook/ })).toBeVisible(); await expect(draft).toHaveValue('Keep this draft while opening Storybook');
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
      previews.update(); await page.getByRole('button', { name: 'Refresh previews', exact: true }).click();
      await expect(page.getByRole('link', { name: /Updated Storybook/ })).toHaveAttribute('href', expected);
      expect(previews.calls.some(path => path.includes('/git/blobs/'))).toBe(true);
      expect(await page.content()).not.toContain('private-github-secret'); expect(remote.requests).toHaveLength(0); expect(remote.objects.size).toBe(0);
    } finally { fixture.dispose(); }
  });
}
