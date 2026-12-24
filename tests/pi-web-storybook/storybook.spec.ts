import { test, expect } from '@playwright/test';
import { createServer, type Server } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';
import { readFileSync } from 'node:fs';

const root = resolve('pi-web/client/storybook-static');
let server: Server, origin: string;

test.beforeAll(async () => {
  if (process.env.PI_WEB_STORYBOOK_PUBLIC_URL) {
    origin = process.env.PI_WEB_STORYBOOK_PUBLIC_URL.replace(/\/$/, '');
    const response = await fetch(`${origin}/build.json`);

    expect(response.ok).toBe(true);
    const metadata = await response.json();

    expect(metadata.kind).toBe('pi-web-storybook'); expect(metadata.storiesOnly).toBe(true);

    if (process.env.PI_WEB_PUBLIC_SHA) expect(metadata.sha).toBe(process.env.PI_WEB_PUBLIC_SHA);

    return;
  }

  const types: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };

  server = createServer(async (request, response) => {
    const path = resolve(root, '.' + new URL(request.url!, 'http://localhost').pathname);

    if (path !== root && !path.startsWith(root + sep)) { response.writeHead(404).end();

      return; }

    try { const file = (await stat(path)).isDirectory() ? resolve(path, 'index.html') : path;

      response.writeHead(200, { 'Content-Type': types[extname(file)] ?? 'application/octet-stream' }); response.end(await readFile(file)); }
    catch { response.writeHead(404).end(); }
  });
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done)); origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
test.afterAll(async () => { if (server) await new Promise<void>(done => server.close(() => done())); });

const shellStories = ['local-runs', 'global-runs', 'phone-global-runs', 'tablet-global-runs', 'launch-anchored-active-workflow', 'launch-anchored-completion-and-review', 'launch-anchored-failed-workflow', 'multiple-launch-anchors', 'phone-launch-anchored-review'].map(name => `pi-web-chat--${name}`);
const index = JSON.parse(readFileSync(resolve(root, 'index.json'), 'utf8')) as { entries: Record<string, { id: string; title: string; type: string }> };
const runsStories = Object.values(index.entries).filter(entry => entry.type === 'story' && (entry.title.startsWith('Pi Web/Runs/') || entry.title === 'Pi Web/Workflows/Inline status' || shellStories.includes(entry.id)));

test('the published catalog includes all Runs, reviews, settings, inline and app-shell scenarios', () => {
  expect(runsStories.length).toBeGreaterThanOrEqual(82);
  for (const id of shellStories) expect(index.entries[id]?.type).toBe('story');
});
for (const story of runsStories) test(`${story.id}: isolated production view renders without host calls`, async ({ page }) => {
  const errors: string[] = [], remote: string[] = [];

  page.on('pageerror', error => { if (!error.message.includes('ResizeObserver loop')) errors.push(error.message); });
  // The existing Beads package imports its icon stylesheet/font from this CDN;
  // that static asset is separate from runtime/credential-host service access.
  page.on('request', request => { const url = new URL(request.url()); const iconAsset = url.hostname === 'cdn.svar.dev' && ['stylesheet', 'font'].includes(request.resourceType());

    if ((url.protocol === 'http:' || url.protocol === 'https:') && !iconAsset && (url.origin !== new URL(origin).origin || url.pathname.startsWith('/api/') || url.pathname.endsWith('/extension-runtime.js'))) remote.push(request.url()); });
  await page.goto(`${origin}/iframe.html?id=${story.id}&viewMode=story`);
  const selector = story.title.endsWith('/Settings') ? '.pi-runs-settings' : story.title.endsWith('/Detail') ? '.pi-run-detail' : story.title.endsWith('/Review') ? '.pi-run-review' : story.title.endsWith('/Browser') ? '.pi-runs' : story.title === 'Pi Web/Workflows/Inline status' ? '.chat-workflow' : story.id.includes('runs') ? '.pi-runs' : '.chat-workflow';

  await expect(page.locator(selector).first()).toBeVisible();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  expect(errors).toEqual([]); expect(remote).toEqual([]);
});

test('Runs stories exercise workspace/search/status filters, scope, paging and pinned detail/review/back', async ({ page }) => {
  await page.goto(`${origin}/iframe.html?id=pi-web-runs-browser--all-workspaces&viewMode=story`);
  await expect(page.getByRole('article')).toHaveCount(4);
  await page.getByRole('combobox', { name: 'Workspace', exact: true }).selectOption('payments'); await expect(page.getByRole('article')).toHaveCount(1);
  await page.getByRole('combobox', { name: 'Workspace', exact: true }).selectOption('');
  await page.getByRole('searchbox').fill('keyboard'); await expect(page.getByRole('article')).toHaveCount(1);
  await page.getByRole('button', { name: 'Review changes', exact: true }).click();
  await expect(page.getByLabel('Pinned source diff')).toContainText('+export const sections');
  await page.getByText('Workflow inputs · retained validated request', { exact: true }).click(); await expect(page.getByRole('region', { name: 'Run detail' })).toContainText('acceptanceCriteria');
  await page.getByRole('button', { name: 'Review request', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Workflow review request' })).toContainText('Candidate delivery');
  await page.getByRole('button', { name: 'Back to runs', exact: true }).click(); await expect(page.getByRole('article')).toHaveCount(1);
  await page.goto(`${origin}/iframe.html?id=pi-web-runs-browser--paginated-history&viewMode=story`);
  await expect(page.getByRole('article')).toHaveCount(20);
  await page.getByRole('button', { name: 'Next', exact: true }).click(); await expect(page.getByRole('article')).toHaveCount(20);
  await page.getByRole('button', { name: 'Next', exact: true }).click(); await expect(page.getByRole('article')).toHaveCount(5);
  await expect(page.getByRole('button', { name: 'Next', exact: true })).toBeDisabled();
  await page.goto(`${origin}/iframe.html?id=pi-web-runs-browser--current-chat&viewMode=story`);
  await expect(page.getByRole('article')).toHaveCount(1); await page.getByLabel('Run scope').selectOption('workspace'); await expect(page.getByRole('article')).toHaveCount(3);
});

test('review stories validate feedback, retain failed drafts and explicitly withhold unsupported form submission', async ({ page }) => {
  await page.goto(`${origin}/iframe.html?id=pi-web-runs-review--document-feedback&viewMode=story`);
  await page.getByRole('button', { name: 'Submit review response' }).click(); await expect(page.getByRole('alert')).toContainText('Enter feedback or acknowledge');
  await page.getByRole('textbox', { name: 'Review feedback' }).fill('The pinned candidate matches the assignment.');
  await page.getByRole('button', { name: 'Submit review response' }).click(); await expect(page.getByRole('status')).toContainText('Response saved. No agent inference was started.');
  await expect(page.getByRole('button', { name: 'Submit review response' })).toBeDisabled();
  await page.goto(`${origin}/iframe.html?id=pi-web-runs-review--submission-failed-draft-retained&viewMode=story`);
  await page.getByRole('textbox', { name: 'Review feedback' }).fill('Keep this feedback after the failed submission.');
  await page.getByRole('button', { name: 'Submit review response' }).click(); await expect(page.getByRole('alert')).toContainText('Response not saved');
  await expect(page.getByRole('textbox', { name: 'Review feedback' })).toHaveValue('Keep this feedback after the failed submission.');
  await page.goto(`${origin}/iframe.html?id=pi-web-runs-review--unsupported-form-response&viewMode=story`);
  await page.getByText('Follow-up choices · form definition', { exact: true }).click();
  await expect(page.getByText('Form responses are not yet supported in Pi Web.', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Submit review response' })).toHaveCount(0);
});

test('settings and evidence stories retain entered values and last detail across failures', async ({ page }) => {
  await page.goto(`${origin}/iframe.html?id=pi-web-runs-settings--first-setup&viewMode=story`);
  await page.getByRole('textbox', { name: 'Workspace store repository' }).fill('example/workspace-store');
  await page.getByRole('textbox', { name: 'Workflow record prefix' }).fill('evidence/qrspi-hosted');
  await page.getByRole('button', { name: 'Save default store' }).click(); await expect(page.getByRole('alert')).toContainText('prefix ending in /');
  await expect(page.getByRole('textbox', { name: 'Workflow record prefix' })).toHaveValue('evidence/qrspi-hosted');
  await page.getByRole('textbox', { name: 'Workflow record prefix' }).fill('evidence/qrspi-hosted/'); await page.getByRole('button', { name: 'Save default store' }).click();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await page.goto(`${origin}/iframe.html?id=pi-web-runs-detail--evidence-read-failure&viewMode=story`);
  await page.getByRole('button', { name: 'Inspect timing spans' }).click(); await expect(page.getByRole('alert')).toContainText('Evidence grant unavailable');
  await expect(page.getByLabel('Pinned source diff')).toContainText('+export const sections');
  await page.goto(`${origin}/iframe.html?id=pi-web-runs-detail--delivered-candidate&viewMode=story`);
  await page.getByRole('button', { name: 'Inspect execution events' }).click(); await expect(page.getByRole('region', { name: 'Run detail' })).toContainText('result-recorded');
});

test('launch-anchored workflow actions and global navigation retain the composer draft', async ({ page }) => {
  await page.goto(`${origin}/iframe.html?id=pi-web-chat--launch-anchored-completion-and-review&viewMode=story`);
  const input = page.getByRole('textbox', { name: 'Message', exact: true });

  await input.fill('Keep my unsent follow-up');
  const card = page.getByRole('article', { name: 'Workflow navigation-3' });

  await expect(card).toContainText('Workflow update');
  const result = page.locator('.chat-transcript-content');

  await expect(result.locator('.chat-workflow')).toHaveCount(1);
  await card.getByRole('button', { name: 'Review changes', exact: true }).click(); await expect(page.getByLabel('Pinned source diff')).toBeVisible();
  await page.getByRole('tab', { name: 'Chat', exact: true }).click(); await expect(input).toHaveValue('Keep my unsent follow-up');
  const navigation = page.getByRole('navigation', { name: 'Application' });

  await navigation.getByRole('button', { name: 'Runs', exact: true }).click();
  await expect(page.getByRole('region', { name: 'All workspace runs' })).toBeVisible();
  await navigation.getByRole('button', { name: 'Agents', exact: true }).click(); await expect(input).toHaveValue('Keep my unsent follow-up');
  await page.goto(`${origin}/iframe.html?id=pi-web-chat--multiple-launch-anchors&viewMode=story`);
  await expect(page.locator('.chat-transcript-content .chat-workflow')).toHaveCount(2);
  await expect(page.getByRole('article', { name: 'Workflow navigation-4' })).toContainText('Attempt 1');
  await page.goto(`${origin}/iframe.html?id=pi-web-workflows-inline-status--separate-rerun-attempts&viewMode=story`);
  const attempts = page.getByRole('article', { name: 'Workflow navigation-3' });

  await expect(attempts).toHaveCount(2); await expect(attempts.first()).toContainText('Attempt 1'); await expect(attempts.last()).toContainText('Attempt 2');
});

for (const [width, height] of [[390, 844], [844, 390], [768, 1024], [1024, 768], [900, 1440], [1440, 900]]) test(`${width}x${height}: Runs detail retains filters and pins across rotation in dark and light`, async ({ page }) => {
  await page.setViewportSize({ width, height });

  for (const theme of ['light', 'dark']) {
    await page.goto(`${origin}/iframe.html?id=pi-web-runs-browser--all-workspaces&viewMode=story&globals=theme:${theme}`);
    await page.getByRole('searchbox').fill('keyboard'); await page.getByRole('button', { name: 'Review changes', exact: true }).click();
    await expect(page.getByLabel('Pinned source diff')).toContainText('+export const sections');
    await page.setViewportSize({ width: height, height: width }); await expect(page.getByLabel('Pinned source diff')).toContainText('+export const sections');
    await page.getByRole('button', { name: 'Back to runs', exact: true }).click(); await expect(page.getByRole('searchbox')).toHaveValue('keyboard');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    await page.setViewportSize({ width, height });
  }
});

test('message boundary keeps neighboring messages and composer visible during failure and retry', async ({ page }) => {
  await page.goto(`${origin}/iframe.html?id=pi-web-error-recovery--transcript&viewMode=story`);
  const input = page.getByRole('textbox', { name: 'Message', exact: true });

  await input.fill('Keep my unsent draft');
  await page.getByRole('button', { name: 'Break renderer', exact: true }).click();
  await expect(page.getByRole('alert', { name: 'message display error' })).toBeVisible();
  await expect(page.getByText('Healthy message before failure', { exact: true })).toBeVisible();
  await expect(page.getByText('Healthy message after failure', { exact: true })).toBeVisible();
  await expect(input).toHaveValue('Keep my unsent draft'); await input.fill('Still usable after failure');
  await page.getByRole('button', { name: 'Repair renderer', exact: true }).click();
  await page.getByRole('button', { name: 'Retry display', exact: true }).click();
  await expect(page.getByText('Conversation is visible.', { exact: true })).toBeVisible();
  await expect(input).toHaveValue('Still usable after failure'); await expect(page.getByRole('alert')).toHaveCount(0);
});

test('separate Storybook manager opens the production chat story', async ({ page }) => {
  await page.goto(`${origin}/?path=/story/pi-web-chat--conversation`);
  await expect(page.frameLocator('#storybook-preview-iframe').getByRole('textbox', { name: 'Message', exact: true })).toBeVisible();
});

for (const [id, text] of [
  ['pi-web-chat--conversation', 'Browser conversation architecture'], ['pi-web-chat--draft', 'What can I help you with?'],
  ['pi-web-chat--tool-calls', 'Inspect the project'], ['pi-web-chat--interrupted', 'previous turn was interrupted'],
  ['pi-web-chat--save-error', 'Storage is unavailable'], ['pi-web-chat--phone', 'Browser conversation architecture'],
  ['pi-web-chat--tablet', 'Browser conversation architecture'], ['pi-web-messages--markdown-and-code', 'Browser conversations'],
  ['pi-web-messages--thinking-and-tools', 'Inspect the project'], ['pi-web-messages--streaming', 'incrementally'],
  ['pi-web-messages--provider-error', 'inference endpoint is unavailable'],
  ['pi-web-messages--deferred-host-content', 'view full output'],
]) test(`${id}: renders original UI without remote services`, async ({ page }, testInfo) => {
  const errors: string[] = [], requests: string[] = [];

  page.on('pageerror', error => errors.push(error.message)); page.on('request', request => { if (new URL(request.url()).pathname.startsWith('/api/')) requests.push(request.url()); });
  await page.goto(`${origin}/iframe.html?id=${id}&viewMode=story`);
  await expect(page.getByText(text, { exact: false }).first()).toBeVisible();

  if (id === 'pi-web-chat--conversation') {
    expect(await page.locator('.chat-library').evaluate(element => element.getBoundingClientRect().width)).toBe(280);
    await expect(page.locator('.chat-composer')).toHaveCSS('border-top-left-radius', '18px');
    await page.screenshot({ path: testInfo.outputPath('original-style-chat.png') });
  }

  expect(errors).toEqual([]); expect(requests).toEqual([]);
});
test('deferred renderer content uses injected host loaders without Node API calls', async ({ page }) => {
  const requests: string[] = [];

  page.on('request', request => { if (new URL(request.url()).pathname.startsWith('/api/')) requests.push(request.url()); });
  await page.goto(`${origin}/iframe.html?id=pi-web-messages--deferred-host-content&viewMode=story`);
  const thinking = page.getByRole('button', { name: /^Thinking/ });

  if (await thinking.getAttribute('aria-expanded') !== 'true') await thinking.click();

  await expect(page.getByText('Full thinking supplied by the owning host.')).toBeVisible();
  await page.getByRole('button', { name: 'view full output' }).click();
  await page.getByRole('button', { name: /^bash / }).click();
  await expect(page.getByText('Complete output supplied by the owning host.')).toBeVisible();
  expect(requests).toEqual([]);
});
test('retained thinking/tool cards expand results, sidebar toggles and composer stays usable on phone', async ({ page }) => {
  await page.goto(`${origin}/iframe.html?id=pi-web-chat--tool-calls&viewMode=story`);
  await page.getByRole('button', { name: /^read / }).click();
  await expect(page.getByText('export function newConversation()', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: /^bash / }).click();
  await expect(page.getByText('Test failed: expected no saved conversation before first send.')).toBeVisible();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('button', { name: 'Toggle light and dark theme' }).click();
  await page.getByRole('button', { name: 'Close settings', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${origin}/iframe.html?id=pi-web-chat--phone&viewMode=story`);
  await page.getByRole('textbox', { name: 'Message', exact: true }).fill('A draft in the original composer');
  await page.getByRole('button', { name: 'Conversations', exact: true }).click();
  await expect(page.getByRole('navigation', { name: 'Saved conversations' })).toBeVisible();
  await page.getByRole('button', { name: 'Hide conversations' }).click();
  await expect(page.getByRole('textbox', { name: 'Message', exact: true })).toHaveValue('A draft in the original composer');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
});
