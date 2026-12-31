// Run from repository root; uses existing test tools only.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer as httpServer } from 'node:http';
import { mkdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createServer, build } from 'vite';
import { chromium } from '@playwright/test';
import editcopy from '../index.mjs';

const evidence = resolve(process.env.EDITCOPY_EVIDENCE);
const root = resolve('tools/vite-plugin-editcopy/test/fixtures/plain');
const errors = [];
const requests = [];
let browser;
let context;
let vite;
let parent;
let wrapper;

await mkdir(evidence, { recursive: true });

try {
  vite = await createServer({ root, configFile: false, plugins: [editcopy()], server: { host: '127.0.0.1', port: 0 } });
  await vite.listen();
  const childOrigin = vite.resolvedUrls.local[0].replace(/\/$/, '');

  parent = httpServer((req, res) => {
    res.setHeader('Content-Type', 'text/html');
    res.end(`<!doctype html><title>Controlled canvas-like parent</title><h1>Parent — must stay untouched</h1><iframe name="selected" src="${childOrigin}" sandbox="allow-scripts allow-forms allow-same-origin allow-popups" style="width:900px;height:680px"></iframe><iframe name="sibling" src="${childOrigin}" sandbox="allow-scripts allow-forms allow-same-origin allow-popups" style="width:250px;height:680px"></iframe>`);
  });
  await new Promise((done) => parent.listen(0, '127.0.0.1', done));
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
  context = await browser.newContext({ viewport: { width: 1280, height: 900 }, recordVideo: { dir: evidence, size: { width: 1280, height: 900 } } });
  const page = await context.newPage();

  page.on('pageerror', (error) => errors.push(error.message));
  page.on('request', (request) => requests.push(request.url()));
  await page.goto(`http://127.0.0.1:${parent.address().port}`);
  const selected = page.frame({ name: 'selected' });
  const sibling = page.frame({ name: 'sibling' });

  await selected.getByRole('button', { name: 'EditCopy', exact: true }).waitFor();
  assert.equal(await selected.locator('.__ce-panel').count(), 0);
  await page.screenshot({ path: resolve(evidence, '01-inactive-cross-origin.png') });
  // Dynamic creation before activation, using ordinary page behavior.
  await selected.locator('#add').click();
  await selected.getByRole('button', { name: 'EditCopy', exact: true }).click();
  await selected.locator('#added').click();
  await selected.locator('.__ce-popover-textarea').fill('Edited dynamic copy');
  await selected.getByRole('button', { name: 'Save Change', exact: true }).click();
  assert.equal(await selected.locator('#added').textContent(), 'Edited dynamic copy');
  assert.equal(await sibling.locator('.__ce-panel').count(), 0);
  assert.equal(await page.locator('.__ce-panel').count(), 0);
  // Live DOM creation after activation works with delegated events.
  await selected.evaluate(() => {
    const p = document.createElement('p');

    p.id = 'late'; p.textContent = 'Added after activation'; document.body.append(p);
  });
  await selected.locator('#late').click();
  await selected.locator('[data-mode="prompt"]').click();
  await selected.locator('.__ce-popover-textarea').fill('Make this friendlier');
  await selected.getByRole('button', { name: 'Save Change', exact: true }).click();
  assert.equal(await selected.locator('#late').textContent(), 'Added after activation');
  // Mixed text preserves nested element and exact node layout on disposal.
  const mixedBefore = await selected.locator('#mixed').innerHTML();

  await selected.locator('#mixed').click({ position: { x: 10, y: 10 } });
  await selected.locator('.__ce-popover-textarea').fill('Changed direct text ');
  await selected.getByRole('button', { name: 'Save Change', exact: true }).click();
  assert.equal(await selected.locator('#mixed strong').textContent(), 'nested');
  // Literal DOM text cannot become executable HTML in either popover or panel.
  await selected.locator('#literal').click();
  await selected.locator('.__ce-popover-textarea').fill('<svg onload="window.untrustedExecuted=true">');
  await selected.getByRole('button', { name: 'Save Change', exact: true }).click();
  assert.equal(await selected.evaluate(() => window.untrustedExecuted), undefined);
  await selected.locator('.__ce-panel-toggle').click();
  await selected.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: () => Promise.reject(new Error('Controlled denied clipboard')) } }));
  await selected.locator('.__ce-btn-copy').click();
  const markdown = await selected.locator('.__ce-export').inputValue();

  assert.match(markdown, /Edited dynamic copy/);
  assert.match(markdown, /Make this friendlier/);
  assert.match(markdown, /ACTION:\*\* REWRITE/);
  await selected.getByText('Clipboard unavailable.', { exact: false }).waitFor();
  await page.screenshot({ path: resolve(evidence, '02-edits-selectable-markdown.png') });
  await selected.locator('.__ce-btn-stop').click();
  assert.equal(await selected.locator('#mixed').innerHTML(), mixedBefore);
  assert.equal(await selected.locator('#added').textContent(), 'Dynamically added copy');
  assert.equal(await selected.locator('.__ce-panel, .__ce-popover, .__ce-toast, #__copy-editor-styles, .__ce-highlight, .__ce-edited').count(), 0);
  await selected.locator('#headline').click();
  assert.equal(await selected.locator('.__ce-popover').count(), 0);
  await selected.evaluate(() => window.__editcopyLauncher());
  assert.equal(await selected.getByRole('button', { name: 'EditCopy', exact: true }).count(), 0);
  await page.screenshot({ path: resolve(evidence, '03-clean-disposal.png') });
  // R1: hold real editor responses across disposal and rapid reactivation.
  const launcherSource = await readFile(resolve('tools/vite-plugin-editcopy/browser/launcher.js'), 'utf8');
  const installLauncher = () => selected.evaluate((source) => {
    const script = document.createElement('script');

    script.type = 'module'; script.textContent = source; document.body.append(script); script.remove();
  }, launcherSource);

  const assertInactive = async () => {
    assert.equal(await selected.evaluate(() => !!window.__copyEditorActive), false);
    assert.equal(await selected.locator('.__ce-panel, .__ce-popover, #__copy-editor-styles').count(), 0);
  };

  for (const rapid of [false, true]) {
    await installLauncher();
    let release;
    let started;
    let delivered;
    const gate = new Promise((done) => { release = done; });
    const seen = new Promise((done) => { started = done; });
    const finished = new Promise((done) => { delivered = done; });
    let held = false;

    const routeHandler = async (route) => {
      if (held) return route.continue();

      held = true;
      const response = await route.fetch();

      started();
      await gate;
      await route.fulfill({ response });
      delivered();
    };

    await page.route('**/@editcopy-local/editor.js*', routeHandler);
    await selected.getByRole('button', { name: 'EditCopy', exact: true }).click();
    await seen;
    await selected.evaluate(() => {
      window.oldDispose = window.__editcopyLauncher;
      window.staleLoad = document.querySelector('script[src^="/@editcopy-local/editor.js"]');
      window.oldDispose();
    });
    await assertInactive();

    if (rapid) {
      await installLauncher();
      await selected.getByRole('button', { name: 'EditCopy', exact: true }).click();
      await selected.locator('.__ce-panel').waitFor({ state: 'attached' });
      await selected.locator('#headline').click();
      await selected.locator('.__ce-popover-textarea').fill('New generation survives');
      await selected.locator('.__ce-btn-save').click();
      await selected.evaluate(() => { window.newDeactivate = window.__copyEditorDeactivate; window.oldDispose(); });
    }

    release();
    await finished;
    await page.waitForTimeout(300);
    // Also force the detached load's code to execute in Chrome, even if a browser
    // optimized away its network execution. Preserve its original authority.
    const editorSource = await readFile(resolve('tools/vite-plugin-editcopy/extension/editor.js'), 'utf8');

    await selected.evaluate((source) => {
      const late = document.createElement('script');

      late.__editcopyCanActivate = window.staleLoad.__editcopyCanActivate;
      late.textContent = source; document.body.append(late); late.remove();
    }, editorSource);

    if (rapid) {
      assert.equal(await selected.locator('.__ce-panel').count(), 1);
      assert.equal(await selected.locator('#headline').textContent(), 'New generation survives');
      assert.equal(await selected.evaluate(() => window.newDeactivate === window.__copyEditorDeactivate), true);
      await page.screenshot({ path: resolve(evidence, '06-rapid-reactivation.png') });
      await selected.evaluate(() => window.__editcopyLauncher());
      assert.equal(await selected.locator('#headline').textContent(), 'Plain HTML, no React');
    }

    await assertInactive();
    assert.equal(await selected.getByRole('button', { name: 'EditCopy', exact: true }).count(), 0);
    assert.equal(await sibling.locator('.__ce-panel').count(), 0);
    assert.equal(await page.locator('.__ce-panel').count(), 0);
    await page.unroute('**/@editcopy-local/editor.js*', routeHandler);
  }

  await page.screenshot({ path: resolve(evidence, '07-delayed-load-disposed.png') });
  assert.equal(await selected.evaluate(() => !!window.React || !!window.ReactDOM || !!document.querySelector('[data-reactroot]')), false);
  assert.deepEqual(errors, []);
  assert.ok(requests.every((url) => url.startsWith(childOrigin) || url.startsWith(`http://127.0.0.1:${parent.address().port}`)));

  // Build with the plugin must be byte-identical to normal production HTML.
  const normal = resolve(evidence, 'build-normal');
  const withPlugin = resolve(evidence, 'build-plugin');

  await build({ root, configFile: false, build: { outDir: normal, emptyOutDir: true } });
  await build({ root, configFile: false, plugins: [editcopy()], build: { outDir: withPlugin, emptyOutDir: true } });
  assert.equal(await readFile(resolve(normal, 'index.html'), 'utf8'), await readFile(resolve(withPlugin, 'index.html'), 'utf8'));

  // Wrapper resolves the fixture's ancestor Vite and loads a local config without edits.
  wrapper = spawn(process.execPath, ['tools/vite-plugin-editcopy/bin/editcopy-vite.mjs', root, '--config', resolve('tools/vite-plugin-editcopy/test/fixtures/plain/vite.config.mjs'), '--host', '127.0.0.1', '--port', '14987', '--strictPort'], { stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';

  wrapper.stdout.on('data', (data) => { output += data; });
  wrapper.stderr.on('data', (data) => { output += data; });
  let html;

  for (let attempt = 0; attempt < 80; attempt++) {
    try { html = await (await fetch('http://127.0.0.1:14987')).text(); break; } catch { await new Promise((done) => setTimeout(done, 100)); }
  }

  assert.match(html || output, /@editcopy-local\/launcher.js/);
  assert.match(html, /local-config-loaded/);
  console.log('PASS: plain HTML, dynamic edits/prompts, denied clipboard fallback, cross-origin sandbox isolation, clean disposal, delayed-load disposal, rapid reactivation, no React, unchanged production HTML, wrapper/local config');
} finally {
  wrapper?.kill('SIGTERM');

  if (context) await context.close();

  if (browser) await browser.close();

  if (vite) await vite.close();

  if (parent) await new Promise((done) => parent.close(done));
}
