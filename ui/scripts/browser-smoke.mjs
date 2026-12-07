import { chromium } from '@playwright/test';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, extname } from 'node:path';
import assert from 'node:assert/strict';
const root = resolve('dist');
const server = createServer(async (req, res) => {
  try {
    let path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    if (path === '/favicon.ico') { res.writeHead(204); res.end(); return; }
    if (path === '/') path = '/index.html';
    if (!extname(path)) path += '.html';
    const file = resolve(root, '.' + path);
    if (!file.startsWith(root + '/')) throw Error('Invalid path');
    const body = await readFile(file);
    res.setHeader('Content-Type', ({ '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' })[extname(file)] || 'application/octet-stream');
    res.end(body);
  } catch { res.writeHead(404); res.end('Not found'); }
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {}) });
try {
  for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    const context = await browser.newContext({ viewport });
    // Controlled extension-wire fixture: no piWebExtension/global runtime injection.
    // The exported page must load the production runtime and use postMessage RPC.
    await context.addInitScript(() => {
      const grant = [{ origin: location.origin, subpath: '/' }];
      const inference = { id: '11111111-1111-4111-a111-111111111111', revision: '22222222-2222-4222-a222-222222222222', name: 'Controlled provider', model: 'configured-not-opus', transport: 'http-stream-v1', hostedGrants: grant };
      const storage = { id: '33333333-3333-4333-a333-333333333333', revision: '44444444-4444-4444-a444-444444444444', name: 'Controlled storage', endpoint: 'https://storage.example/', bucket: 'chats', prefix: 'existing/', region: 'us-east-1', addressing: 'path', allowRead: true, allowUpload: true, allowOverwrite: false, hostedGrants: grant };
      const objects = new Map(), streams = new Map();
      // Explicit controlled-wire test state, not a runtime replacement.
      const controls = window.controlledWire = { offline: false, hold: false, sessionIds: [] };
      window.addEventListener('message', async event => {
        const message = event.data;
        if (event.source !== window || message?.channel !== 'github-ultimate-page-v1') return;
        const request = message.request;
        let result, error;
        try {
          if (request.operation === 'inferenceConnections') result = [inference];
          else if (request.operation === 's3Connections') result = [storage];
          else if (request.operation === 's3List') result = { objects: [...objects.keys()].map(key => ({ key, size: 1 })) };
          else if (request.operation === 's3Read') result = { key: request.key, base64: objects.get(request.key), size: atob(objects.get(request.key)).length };
          else if (request.operation === 's3Checkpoint') {
            if (controls.offline) throw Error('Controlled storage offline');
            controls.sessionIds.push(request.sessionId);
            const bytes = Uint8Array.from(atob(request.base64), c => c.charCodeAt(0));
            const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(v => v.toString(16).padStart(2, '0')).join('');
            const key = `${storage.prefix}pi-sessions/${request.sessionId}/${new Date().toISOString().replace(/[:.]/g, '-')}-${crypto.randomUUID()}-${hash}.json`;
            objects.set(key, request.base64); result = { key, sha256: hash };
          } else if (request.operation === 'inferenceOpen') {
            const chunk = (delta, finish_reason = null) => `data: ${JSON.stringify({ id: 'wire-fixture', choices: [{ index: 0, delta, finish_reason }] })}\n\n`;
            streams.set(request.requestId, [chunk({ content: 'Connected browser ' }), chunk({ content: 'response' }), chunk({}, 'stop') + 'data: [DONE]\n\n']);
            result = { status: 200, headers: { 'content-type': 'text/event-stream' } };
          } else if (request.operation === 'inferenceRead') {
            if (controls.hold) await new Promise(resolve => { const timer = setInterval(() => { if (!controls.hold) { clearInterval(timer); resolve(); } }, 20); });
            const chunks = streams.get(request.requestId); result = { text: chunks.shift() || '', done: !chunks.length };
          } else if (request.operation === 'inferenceCancel') { streams.delete(request.requestId); result = null; }
          else throw Error('Controlled host does not support ' + request.operation);
        } catch (cause) { error = cause.message; }
        window.postMessage({ channel: 'github-ultimate-extension-v1', version: 1, relayRevision: 5, requestId: message.requestId, ok: !error, ...(error ? { error } : { result }) }, location.origin);
      });
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.stack || error.message));
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    page.on('requestfailed', request => errors.push(`Request failed: ${request.url()} ${request.failure()?.errorText}`));
    page.on('response', response => { if (response.status() >= 400) errors.push(`HTTP ${response.status()}: ${response.url()}`); });
    const base = `http://127.0.0.1:${server.address().port}`;
    await page.goto(base, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => window.piWebExtension?.protocolVersion === 2);
    const input = page.locator('textarea');
    await input.fill('Retain my draft');
    await input.press('Enter');
    await page.getByText('Select an inference connection and S3 storage in Connections.', { exact: false }).last().waitFor();
    assert.equal(await input.inputValue(), 'Retain my draft');
    await input.fill('');
    await page.goto(base + '/connections', { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: /Controlled storage/ }).click();
    await page.getByRole('button', { name: /Controlled provider/ }).click();
    await page.goto(base, { waitUntil: 'networkidle' });
    // Full navigation resets deliberate in-memory selection. Use SPA links for
    // connected interaction so the same SessionProvider owns the conversation.
    await page.getByText('Connections and models', { exact: true }).click();
    await page.getByRole('button', { name: /Controlled storage/ }).click();
    await page.getByRole('button', { name: /Controlled provider/ }).click();
    await page.goBack();
    await input.fill('Hello connected host');
    await input.press('Enter');
    await page.getByText('Connected browser response', { exact: false }).last().waitFor();
    assert.equal(await input.inputValue(), '');
    assert.equal(await page.getByText('Opus', { exact: true }).count(), 0);
    await page.getByText('Saved · idle', { exact: true }).waitFor();
    async function showNewChat() {
      // Allow the sidebar translate transition to settle before checking bounds.
      await page.waitForTimeout(350);
      if (viewport.width < 768 && (await page.getByRole('button', { name: 'New chat', exact: true }).boundingBox())?.x < 0) {
        await page.getByRole('button', { name: 'Open sidebar', exact: true }).click();
      }
      return page.getByRole('button', { name: 'New chat', exact: true });
    }
    async function closeMobileSidebar() {
      if (viewport.width < 768) await page.getByRole('button', { name: 'Close sidebar', exact: true }).last().click();
    }
    const firstId = await page.evaluate(() => window.controlledWire.sessionIds.at(-1));
    assert.ok(firstId);
    await input.fill('Protected browser draft');
    await (await showNewChat()).click();
    assert.equal(await input.inputValue(), 'Protected browser draft');
    await page.getByText('Connected browser response', { exact: false }).last().waitFor();
    await closeMobileSidebar();
    await input.fill('');
    // Rejected actions on the catalog also stay put rather than navigating.
    await input.fill('Catalog guard');
    await showNewChat();
    await page.getByText('Open saved conversations', { exact: true }).click();
    await closeMobileSidebar();
    await page.getByRole('button', { name: 'New conversation', exact: true }).click();
    assert.equal(new URL(page.url()).pathname, '/chats');
    await page.goBack();
    assert.equal(await input.inputValue(), 'Catalog guard');
    await input.fill('');
    await (await showNewChat()).click();
    await page.getByText('Connected browser response', { exact: false }).waitFor({ state: 'hidden' });
    await page.evaluate(() => { window.controlledWire.hold = true; });
    await input.fill('Distinct second session'); await input.press('Enter');
    await (await showNewChat()).click();
    await page.getByText('Stop and save this conversation and clear its draft before switching.', { exact: false }).first().waitFor();
    assert.equal(await input.inputValue(), '');
    await page.evaluate(() => { window.controlledWire.offline = true; window.controlledWire.hold = false; });
    await closeMobileSidebar();
    await page.getByText('Save failed · idle', { exact: true }).waitFor();
    await (await showNewChat()).click();
    await page.getByText('Connected browser response', { exact: false }).last().waitFor();
    await closeMobileSidebar();
    await page.evaluate(() => { window.controlledWire.offline = false; });
    await page.getByRole('button', { name: 'Retry save', exact: true }).click();
    await page.getByText('Saved · idle', { exact: true }).waitFor();
    const secondId = await page.evaluate(() => window.controlledWire.sessionIds.at(-1));
    assert.ok(secondId); assert.notEqual(firstId, secondId);
    if (viewport.width >= 768) await page.getByRole('button', { name: 'Collapse sidebar', exact: true }).click();
    // Exercise the collapsed rail as well as expanded desktop/mobile footer.
    await (await showNewChat()).click();
    await page.getByText('Connected browser response', { exact: false }).waitFor({ state: 'hidden' });
    for (const route of ['/settings', '/capabilities', '/attachments', '/model-picker', '/chats']) {
      await page.goto(base + route, { waitUntil: 'networkidle' });
      await page.waitForFunction(() => window.piWebExtension?.protocolVersion === 2);
    }
    await page.waitForFunction(() => window.piWebExtension?.protocolVersion === 2);
    assert.deepEqual(errors, [], `Strict runtime errors at ${viewport.width}px`);
    await context.close();
    console.log(`Strict exported browser smoke passed: ${viewport.width}px`);
  }
} finally { await browser.close(); await new Promise(r => server.close(r)); }
