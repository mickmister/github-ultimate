import { chromium } from '@playwright/test';
import { createHash } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
import { staticPreview } from './static-preview.mts';
import { controlledRuntime } from './controlled-runtime.mjs';

const evidence = process.env.REVIEW_CAPTURE_DIR;

if (!evidence) throw Error('REVIEW_CAPTURE_DIR required');

await mkdir(evidence, { recursive: true });
const server = staticPreview(resolve('dist'), '/ui');

await new Promise(done => server.listen(0, '127.0.0.1', done));
const origin = `http://127.0.0.1:${server.address().port}`;
const compact = `${origin}/previews/landing.html?variant=plain--one`;
const cross = 'https://mickmister.github.io/ui/storybook/iframe.html?id=plain--cross';
const privileged = `${origin}/ui/review-canvas/?auth=fixture`;
const links = `[Plain preview](${compact})\n\n[Cross preview](${cross})\n\n[App link](${privileged})`;
const hash = value => createHash('sha1').update(value).digest('hex');
const blobs = {}, tree = [];

function add(resource, text) {
 const sha = hash(`blob ${Buffer.byteLength(text)}\0${text}`);

 blobs[sha] = { sha, encoding: 'base64', size: Buffer.byteLength(text), content: Buffer.from(text).toString('base64') };
 tree.push({ path: 'documents/' + resource, type: 'blob', mode: '100644', sha, size: Buffer.byteLength(text) });

 return sha;
}

const snapshot = hash('inline controlled snapshot');
const doc = add('threads/task/doc.md', '# Controlled inline preview\n\nNo credentials or live content.\n\n' + links);

add('workspace/manifest.json', JSON.stringify({ schema_version: 1, workspace: 'controlled', purpose: 'Private controlled fixture', observed_at: '2026-11-12T00:00:00Z' }));
const fixture = JSON.parse(await readFile('tests/fixtures/exact-review.json', 'utf8'));

fixture.questions[2].description = links;
const form = add('forms/acceptance.json', JSON.stringify(fixture));
const pin = { resource: 'threads/task/doc.md', version_kind: 'git-blob', version: doc, snapshot };
const request = { kind: 'review-request', schema_version: 1, request_id: 'controlled-request', revision_id: 'r1', workspace: 'controlled', bead_id: 'task-0wr.15.10.17', thread: 'threads/task-0wr.15.10.17', title: 'Controlled inline editing review', purpose: links, question: 'Inspect local preview only', status: 'published', change_kind: 'proposal', members: [{ id: 'doc', label: 'Pinned scenario', kind: 'document', target: pin }, { id: 'form', label: 'Four-question observations', kind: 'form', bead_id: fixture.task_id, form_id: fixture.id, dsl: { ...pin, resource: 'forms/acceptance.json', version: form } }] };
const version = add('review-requests/controlled-request/request.json', JSON.stringify(request));
const params = new URLSearchParams({ repository: 'owner/storage', workspace: 'controlled', request: 'controlled-request', version, snapshot });
const browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}) });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, ...(process.env.REVIEW_VIDEO ? { recordVideo: { dir: evidence, size: { width: 1440, height: 1000 } } } : {}) });
const errors = [];
const calls = [];
const html = `<!doctype html><html style="background:#edf2fa;color:#172033;font:18px system-ui"><body style="margin:32px"><h1>Plain HTML product preview</h1><p id="copy">Original <strong>child</strong> text</p><p id="dynamic">Initial dynamic copy</p><button id="counter" onclick="this.textContent=String(Number(this.textContent)+1)">0</button><input aria-label="Retained input"><div style="height:1200px">Scrollable live state</div><script>window.fixtureIdentity={};setTimeout(()=>document.querySelector('#dynamic').textContent='Dynamic before activation',50);</script></body></html>`;

await context.route('**/extension-runtime.js', route => route.fulfill({ contentType: 'text/javascript', body: controlledRuntime }));
// Static non-React HTTP documents only; no editor/plugin is added to these bytes.
await context.route('**/storybook/iframe.html?**', route => route.fulfill({ contentType: 'text/html', body: html }));
await context.route('**/previews/landing.html?**', route => route.fulfill({ contentType: 'text/html', body: html }));
await context.addInitScript(initial => {
 window.fixtureCalls = [];
 window.addEventListener('message', event => {
  const message = event.data;

  if (event.source !== window || message?.channel !== 'github-ultimate-page-v1') return;

  const request = message.request;

  window.fixtureCalls.push(request);
  let result, error;

  if (request.operation === 'connections') result = [{ id: 'a6075abf-226e-4c88-977c-e11404e59f32', name: 'Controlled account', user: { id: 1, login: 'fixture' }, installation: { id: 9, account: 'fixture' } }];
  else if (request.operation === 'discover') result = { capabilities: ['reviewWrite'] };
  else if (request.operation === 'gitRefs') result = request.prefix === 'documents/' ? [{ ref: 'refs/documents/controlled', object: { sha: initial.snapshot } }] : [];
  else if (request.operation === 'gitCommit') result = { sha: request.oid, tree: { sha: initial.treeSha } };
  else if (request.operation === 'gitTree') result = { sha: request.oid, truncated: false, tree: initial.tree };
  else if (request.operation === 'gitBlob') result = initial.blobs[request.oid];
  else error = 'Forbidden controlled operation: ' + request.operation;

  window.postMessage({ channel: 'github-ultimate-extension-v1', version: 1, relayRevision: 5, requestId: message.requestId, ok: !error, result, error }, location.origin);
 });
}, { blobs, tree, snapshot, treeSha: hash('tree') });
const page = await context.newPage();

page.setDefaultTimeout(15000);

page.on('pageerror', e => errors.push(e.message));

async function shot(name) { await page.screenshot({ path: `${evidence}/${name}.png` }); }

async function activate(card, label = 'Live') { await card.getByRole('button', { name: `Edit copy — ${label} preview`, exact: true }).click(); }

async function edit(frame, selector, value) {
 await frame.locator(selector).click();
 await frame.locator('.__ce-popover-textarea').fill(value);
 await frame.getByRole('button', { name: 'Save Change', exact: true }).click();
}

try {
 await page.goto(`${origin}/ui/review-canvas/?${params}`, { waitUntil: 'networkidle' });
 const show = page.getByRole('button', { name: 'Show board controls', exact: true });

 await show.or(page.getByRole('button', { name: 'Hide board controls', exact: true })).waitFor();

 if (await show.count()) await show.click();

 await page.waitForTimeout(1500);
 const hide = page.getByRole('button', { name: 'Hide board controls', exact: true });

 if (await hide.count()) await hide.click();

 await page.getByRole('button', { name: 'Focus Pinned scenario', exact: true }).click();
 await page.getByRole('link', { name: 'Plain preview', exact: true }).filter({ visible: true }).click();
 const card = page.locator('.review-focus-card[open]');
 let frame = card.frameLocator('iframe');

 await frame.locator('#dynamic').getByText('Dynamic before activation').waitFor();
 await frame.getByRole('textbox', { name: 'Retained input' }).fill('Keep this live value');
 await frame.locator('#counter').click();
 await frame.locator('body').evaluate(el => { window.savedIdentity = window.fixtureIdentity; window.scrollTo(0, 200); });
 await shot('01-same-origin-live');

 // Each assignment can fail after the real editor has executed. In particular,
 // replaceState failure must restore the already-installed pushState wrapper.
 for (const method of ['pushState', 'replaceState']) {
  await frame.locator('body').evaluate((_, method) => {
   window.originalHistory = Object.fromEntries(['pushState', 'replaceState'].map(key => [key, { fn: history[key], descriptor: Object.getOwnPropertyDescriptor(history, key) }]));
   Object.defineProperty(history, method, { value: history[method], writable: false, configurable: true });
  }, method);
  await activate(card);
  await card.getByRole('status').getByText(/Editing unavailable/).waitFor();
  assert.equal(await frame.locator('body').evaluate(() => !!window.__copyEditorActive || !!window.__copyEditorDeactivate), false, `${method} failure rolls back editor`);
  assert.equal(await frame.locator('.__ce-panel').count(), 0);
  assert.ok(await frame.locator('body').evaluate(() => ['pushState', 'replaceState'].every(key => history[key] === window.originalHistory[key].fn)), 'No partial History wrappers');
  await shot(`rollback-${method}`);
  await frame.locator('body').evaluate((_, method) => {
   const original = window.originalHistory[method];

   if (original.descriptor) Object.defineProperty(history, method, original.descriptor);
   else delete history[method];
  }, method);
  await activate(card);
  await edit(frame, '#dynamic', `Reactivated after ${method}`);
  await card.getByRole('button', { name: 'Stop editing — Live preview', exact: true }).click();
  assert.equal(await frame.locator('#dynamic').textContent(), 'Dynamic before activation');
  await frame.locator('body').evaluate(() => history.replaceState({}, '', location.href));
  await page.waitForTimeout(150);
  assert.equal(await frame.locator('.__ce-panel').count(), 0, 'No stale timer or listener reactivation');
 }

 await frame.locator('body').evaluate(() => window.scrollTo(0, 200));
 await activate(card);
 assert.equal(await frame.locator('body').evaluate(() => window.scrollY), 200, 'Activation retains live scroll');
 await frame.locator('body').evaluate(() => window.scrollTo(0, 0));
 await edit(frame, '#dynamic', 'Inline edited dynamic copy');
 assert.equal(await frame.getByRole('textbox', { name: 'Retained input' }).inputValue(), 'Keep this live value');
 assert.equal(await frame.locator('#counter').textContent(), '1');
 assert.ok(await frame.locator('body').evaluate(() => window.savedIdentity === window.fixtureIdentity));
 await frame.locator('.__ce-panel-toggle').click();
 await frame.getByRole('button', { name: 'Copy', exact: true }).click();
 await frame.getByRole('textbox', { name: 'Selectable Markdown export' }).waitFor();
 assert.match(await frame.getByRole('textbox', { name: 'Selectable Markdown export' }).inputValue(), /Inline edited dynamic copy/);
 await shot('02-edit-markdown-fallback');
 await card.getByRole('button', { name: 'Stop editing — Live preview', exact: true }).click();
 assert.equal(await frame.locator('#dynamic').textContent(), 'Dynamic before activation');
 assert.equal(await frame.locator('.__ce-panel').count(), 0);
 await activate(card);
 await edit(frame, '#copy', 'Mixed content edit');
 assert.equal(await frame.locator('#copy strong').textContent(), 'child');
 await frame.locator('body').press('Escape');
 assert.equal(await frame.locator('#copy').textContent(), 'Original child text');
 // A separately activated real editor is not toggled or disposed by this action.
 const sharedEditor = await readFile('../tools/vite-plugin-editcopy/extension/editor.js', 'utf8');
 const live = await card.locator('iframe').elementHandle();
 const liveFrame = await live.contentFrame();

 await liveFrame.addScriptTag({ content: sharedEditor });
 await frame.locator('body').evaluate(() => window.otherEditor = window.__copyEditorDeactivate);
 await activate(card);
 await card.getByRole('status').getByText(/Editing unavailable/).waitFor();
 assert.ok(await frame.locator('body').evaluate(() => window.otherEditor === window.__copyEditorDeactivate && window.__copyEditorActive));
 await frame.locator('body').evaluate(() => window.otherEditor());
 await card.getByRole('button', { name: 'Compare', exact: true }).click();
 const desktop = card.frameLocator('iframe[title^="Live preview:"]');
 const phone = card.frameLocator('iframe[title^="Mobile preview:"]');

 await phone.locator('#dynamic').waitFor();
 await activate(card, 'Desktop');
 await activate(card, 'Mobile');
 await edit(desktop, '#dynamic', 'Desktop isolated edit');
 await edit(phone, '#dynamic', 'Phone isolated edit');
 assert.equal(await desktop.locator('#dynamic').textContent(), 'Desktop isolated edit');
 assert.equal(await phone.locator('#dynamic').textContent(), 'Phone isolated edit');
 await shot('03-compare-independent');
 await card.getByRole('button', { name: 'Stop editing — Mobile preview', exact: true }).click();
 assert.equal(await phone.locator('#dynamic').textContent(), 'Dynamic before activation');
 assert.equal(await desktop.locator('#dynamic').textContent(), 'Desktop isolated edit');
 await desktop.locator('body').evaluate(() => history.pushState({}, '', '/ui/review-canvas/'));
 await card.getByRole('button', { name: 'Edit copy — Desktop preview', exact: true }).waitFor();
 assert.equal(await desktop.locator('#dynamic').textContent(), 'Dynamic before activation');
 await activate(card, 'Desktop');
 await card.getByRole('status').getByText(/Editing unavailable/).waitFor();
 assert.equal(await desktop.locator('.__ce-panel').count(), 0);
 await shot('04-navigation-refused');
 // Return exact URL does not auto-start. Full replacement also revokes authority.
 await desktop.locator('body').evaluate((_, url) => history.replaceState({}, '', url), compact);
 assert.equal(await desktop.locator('.__ce-panel').count(), 0);
 await activate(card, 'Desktop');
 await edit(desktop, '#dynamic', 'Will be discarded on mode change');
 await activate(card, 'Mobile');
 await edit(phone, '#dynamic', 'Will be restored on unmount');
 const removedDocument = await card.locator('iframe[title^="Mobile preview:"]').evaluateHandle(el => el.contentDocument);

 await card.getByRole('button', { name: 'Fluid', exact: true }).click();
 assert.equal(await removedDocument.evaluate(doc => doc.querySelector('#dynamic').textContent), 'Dynamic before activation', 'Removed phone document restored');
 assert.equal(await removedDocument.evaluate(doc => doc.querySelectorAll('.__ce-panel').length), 0, 'Unmount disposes editor');
 await removedDocument.dispose();
 frame = card.frameLocator('iframe');
 assert.equal(await frame.locator('#dynamic').textContent(), 'Dynamic before activation');
 await activate(card);
 await page.getByRole('button', { name: 'Exit focus mode', exact: true }).click();
 await page.getByRole('button', { name: /Focus .*landing\.html/, exact: true }).click();
 assert.equal(await card.frameLocator('iframe').locator('.__ce-panel').count(), 0);
 await activate(card);
 await card.frameLocator('iframe').locator('body').evaluate((_, url) => location.href = url + '&replacement=1', compact);
 await card.getByRole('button', { name: 'Edit copy — Live preview', exact: true }).waitFor();
 await activate(card);
 await card.getByRole('status').getByText(/Editing unavailable/).waitFor();
 assert.equal(await card.frameLocator('iframe').locator('.__ce-panel').count(), 0);
 // Exact-URL reload with strict CSP fails gracefully; no eval fallback.
 await context.route(compact, route => route.fulfill({ contentType: 'text/html', headers: { 'Content-Security-Policy': "script-src 'none'" }, body: html }));
 await card.frameLocator('iframe').locator('body').evaluate((_, url) => location.href = url, compact);
 await card.frameLocator('iframe').locator('#dynamic').getByText('Initial dynamic copy').waitFor();
 await activate(card);
 await card.getByRole('status').getByText(/Editing unavailable/).waitFor();
 assert.equal(await card.frameLocator('iframe').locator('.__ce-panel').count(), 0);
 await shot('05-policy-blocked-graceful');
 await page.getByRole('button', { name: 'Exit focus mode', exact: true }).click();
 await page.getByRole('button', { name: 'Focus Pinned scenario', exact: true }).click();
 await page.getByRole('link', { name: 'Cross preview', exact: true }).filter({ visible: true }).click();
 await card.frameLocator('iframe').locator('#dynamic').waitFor();
 assert.equal(new URL(await card.locator('iframe').getAttribute('src')).origin, new URL(cross).origin);
 // Catalog-approved second origin is still not same-origin editing authority.
 await shot('06-second-origin-no-inline-action');
 assert.equal(await page.locator('.review-focus-card[open] .preview-edit-tools').count(), 0);
 calls.push(...await page.evaluate(() => window.fixtureCalls));
 assert.ok(!calls.some(call => /Write|dispatch|submit/i.test(call.operation)), 'No Git/action writes');
 assert.equal(await page.evaluate(() => !!window.__copyEditorActive), false, 'No parent editor');
 assert.deepEqual(errors, []);
 console.log('PASS actual /ui production card, non-Storybook vanilla HTML /previews/landing.html with differing base, both History failure rollback/reactivation, in-place state, rollback, Markdown fallback, Compare isolation, Escape, mode/focus cleanup, navigation refusal, second-origin denial, no Git writes');
} catch (error) {
 await shot('failure');
 console.error(await page.locator('body').innerText());

 throw error;
} finally {
 await context.close();
 await browser.close();
 await new Promise(done => server.close(done));
}
