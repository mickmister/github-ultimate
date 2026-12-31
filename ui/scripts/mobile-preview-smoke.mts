// Real browser proof of the EXACT native-injected payload, plain HTML only.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from '@playwright/test';
import { documentPayload, probePayload, activationPayload, cleanupPayload } from '../src/reviews/mobile-preview-payload.ts';

const evidence = process.env.EDITCOPY_EVIDENCE!;

await mkdir(evidence, { recursive: true });
const editor = await readFile(new URL('../../tools/vite-plugin-editcopy/extension/editor.js', import.meta.url), 'utf8');
const fixture = '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Controlled plain HTML mobile preview</title><style>body{font:18px system-ui;margin:24px;background:#f3f5fa;color:#182033}h1{font-size:28px}p{line-height:1.6}</style><h1 id="headline">Plain HTML review preview</h1><p id="copy">Original mobile copy</p><p id="late">Second paragraph for prompt</p><iframe title="nested" src="/child"></iframe>';
const server = createServer((_req, res) => { res.setHeader('Content-Type', 'text/html'); res.end(fixture); });

await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
const port = (server.address() as { port: number }).port;
const url = `http://127.0.0.1:${port}/preview?exact=1`;
const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, recordVideo: { dir: evidence, size: { width: 390, height: 844 } } });
const page = await context.newPage();
const errors: string[] = [];

page.on('pageerror', error => errors.push(error.message));

try {
  await page.goto(url);
  assert.equal(await page.evaluate(() => 'React' in window), false);
  await page.screenshot({ path: resolve(evidence, '01-plain-html-inactive.png') });
  // Bridge mock transports ONLY document identity, as on native. No content.
  await page.evaluate(() => { (window as any).messages = []; (window as any).ReactNativeWebView = { postMessage: (data: string) => (window as any).messages.push(JSON.parse(data)) }; });
  await page.evaluate(documentPayload(url, 'session'));
  await page.evaluate(probePayload(url, 'session', 'request'));
  const identity = await page.evaluate(() => (window as any).messages.at(-1));

  assert.equal(identity.request, 'request');
  const payload = activationPayload(editor, url, 'session', identity.document);

  await page.evaluate(activationPayload(editor, url, 'stale', identity.document));
  assert.equal(await page.locator('.__ce-panel').count(), 0);
  await page.evaluate(payload);
  await page.locator('#copy').click();
  await page.locator('.__ce-popover-textarea').fill('Edited on mobile — locally');
  await page.getByRole('button', { name: 'Save Change', exact: true }).click();
  assert.equal(await page.locator('#copy').textContent(), 'Edited on mobile — locally');
  await page.locator('#late').click();
  await page.locator('[data-mode="prompt"]').click();
  await page.locator('.__ce-popover-textarea').fill('Make this welcoming');
  await page.getByRole('button', { name: 'Save Change', exact: true }).click();
  await page.locator('.__ce-panel-toggle').click();
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: () => Promise.reject(Error('Controlled denial')) } }));
  await page.locator('.__ce-btn-copy').click();
  assert.match(await page.locator('.__ce-export').inputValue(), /Edited on mobile — locally/);
  assert.match(await page.locator('.__ce-export').inputValue(), /Make this welcoming/);
  await page.getByText('Clipboard unavailable.', { exact: false }).waitFor();
  await page.screenshot({ path: resolve(evidence, '02-mobile-edits-markdown-fallback.png') });
  assert.equal(await page.frameLocator('iframe').locator('.__ce-panel').count(), 0);
  await page.evaluate(payload); // idempotent, does not toggle editor off
  assert.equal(await page.locator('.__ce-panel').count(), 1);
  // Same-document navigation revokes immediately, not just on timer tick.
  await page.evaluate(() => history.pushState({}, '', '/other'));
  assert.equal(await page.locator('.__ce-panel').count(), 0);
  assert.equal(await page.locator('#copy').textContent(), 'Original mobile copy');
  await page.evaluate(payload);
  assert.equal(await page.locator('.__ce-panel').count(), 0);
  await page.screenshot({ path: resolve(evidence, '03-navigation-revoked.png') });
  await page.goto(url);
  await page.evaluate(documentPayload(url, 'session'));
  await page.evaluate(payload); // identical URL, different Document identity
  assert.equal(await page.locator('.__ce-panel').count(), 0);
  await page.evaluate(() => { (window as any).ReactNativeWebView = { postMessage: (data: string) => { (window as any).latest = JSON.parse(data); } }; });
  await page.evaluate(probePayload(url, 'new-session', 'new-request')); // old owner cannot be overwritten by stale probe
  assert.equal(await page.evaluate(() => (window as any).latest), undefined);
  await page.evaluate(cleanupPayload);
  await page.evaluate(documentPayload(url, 'new-session'));
  await page.evaluate(probePayload(url, 'new-session', 'new-request'));
  const fresh = await page.evaluate(() => (window as any).latest);

  await page.evaluate(activationPayload(editor, url, 'new-session', fresh.document));
  await page.evaluate(payload); // stale old activation cannot toggle new editor
  assert.equal(await page.locator('.__ce-panel').count(), 1);
  await page.evaluate(cleanupPayload);
  assert.equal(await page.locator('.__ce-panel, .__ce-popover, #__copy-editor-styles').count(), 0);
  assert.deepEqual(errors, []);
  console.log('PASS exact mobile payload in real Chromium: no React, explicit activation, text/prompt, denied-clipboard Markdown, nested frame isolation, navigation restoration, same-URL stale-document rejection, new-session isolation, cleanup');
} finally { await context.close(); await browser.close(); server.close(); }
