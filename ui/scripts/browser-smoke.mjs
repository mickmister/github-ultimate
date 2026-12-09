import { chromium } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { previewPrefix, staticPreview } from './static-preview.mts';
import assert from 'node:assert/strict';
const root = resolve(process.env.UI_EXPORT_DIR || 'dist');
const prefix = previewPrefix(process.env.EXPO_BASE_URL || '');
if (prefix) {
  const metadata = JSON.parse(await readFile(resolve(root, 'build.json'), 'utf8'));
  for (const [field, expected] of Object.entries({ kind: 'expo-ui', basePath: prefix, repository: process.env.GITHUB_REPOSITORY, branch: process.env.GITHUB_REF_NAME, sha: process.env.GITHUB_SHA })) {
    assert.ok(expected, `Missing expected ${field}`);
    assert.equal(metadata[field], expected, `Export identity ${field}`);
  }
}
const server = staticPreview(root, prefix);
await new Promise(r => server.listen(0, '127.0.0.1', r));
const browser = await chromium.launch({ headless: true });
try {
  for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    const context = await browser.newContext({ viewport });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.stack || error.message));
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    page.on('requestfailed', request => errors.push(`Request failed: ${request.url()} ${request.failure()?.errorText}`));
    page.on('response', response => { if (response.status() >= 400) errors.push(`HTTP ${response.status()}: ${response.url()}`); });
    const origin = `http://127.0.0.1:${server.address().port}`;
    const base = origin + prefix;
    if (prefix) assert.equal((await fetch(origin + '/')).status, 404, 'No root fallback');
    await page.goto(base + '/', { waitUntil: 'networkidle' });
    const scripts = await page.locator('script[src]').evaluateAll(nodes => nodes.map(node => node.src));
    assert.ok(scripts.length > 0, 'Emitted app scripts');
    for (const script of scripts) assert.ok(script.startsWith(base + '/'), 'App script under exact base');
    const appBundle = await (await fetch(scripts.find(script => script.includes('/_expo/static/js/')))).text();
    if (prefix) assert.ok(appBundle.includes(`\\"baseUrl\\":\\"${prefix}\\"`) || appBundle.includes(JSON.stringify(prefix)), 'Emitted Expo base URL');
    const input = page.locator('textarea');
    const send = page.getByRole('button', { name: 'Send message', exact: true });
    await input.fill('   ');
    await input.press('Enter');
    assert.equal(await input.inputValue(), '   ');
    assert.equal(await input.evaluate(el => el === document.activeElement), true);
    await input.fill('first');
    await input.press('Shift+Enter');
    await input.press('x');
    assert.equal(await input.inputValue(), 'first\nx');
    await input.fill('IME draft');
    await input.evaluate(el => {
      el.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
      el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true, cancelable: true }));
      el.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
      el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 229, bubbles: true, cancelable: true }));
    });
    assert.equal(await input.inputValue(), 'IME draft');
    assert.equal(await input.evaluate(el => el === document.activeElement), true);
    await input.fill('Hello fixture');
    await input.evaluate(el => {
      for (let i = 0; i < 2; i++) el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    });
    await page.getByText('Hello fixture', { exact: true }).waitFor();
    assert.equal(await page.getByText('Hello fixture', { exact: true }).count(), 1);
    assert.equal(await input.inputValue(), '');
    assert.equal(await input.evaluate(el => el === document.activeElement), false);
    assert.equal(await send.isDisabled(), true, 'keyboard recovery occurs during generation');
    await input.fill('busy draft');
    await input.press('Enter');
    assert.equal(await input.inputValue(), 'busy draft');
    assert.equal(await input.evaluate(el => el === document.activeElement), true);
    await page.getByText('Hope that helps!', { exact: false }).waitFor({ timeout: 20000 });
    await send.click();
    await page.getByText('busy draft', { exact: true }).waitFor();
    assert.equal(await input.inputValue(), '');
    assert.equal(await input.evaluate(el => el === document.activeElement), false);
    if (viewport.width < 768) {
      await page.getByRole('button', { name: 'Open sidebar', exact: true }).click();
      await page.getByText('Preview workspace', { exact: true }).waitFor();
      await page.getByRole('button', { name: 'Close sidebar', exact: true }).last().click();
    } else {
      await page.getByRole('button', { name: 'Collapse sidebar', exact: true }).click();
    }
    for (const [route, content] of Object.entries({ '/settings': 'Billing', '/capabilities': 'Code execution and file creation', '/attachments': 'Camera', '/model-picker': 'Extended thinking', '/chats': 'Expo Job offer' })) {
      await page.goto(base + route, { waitUntil: 'networkidle' });
      await page.reload({ waitUntil: 'networkidle' });
      assert.equal(new URL(page.url()).pathname, prefix + route);
      await page.getByText(content, { exact: true }).last().waitFor();
    }
    await page.goto(base + '/settings', { waitUntil: 'networkidle' });
    // Use an actual Expo Link, not a document navigation, and verify history back.
    await page.evaluate(() => { globalThis.__smokeDocument = 'same-document'; });
    await page.getByText('Capabilities', { exact: true }).last().click();
    await page.waitForURL(base + '/capabilities');
    assert.equal(await page.evaluate(() => globalThis.__smokeDocument), 'same-document');
    await page.goBack({ waitUntil: 'networkidle' });
    await page.waitForURL(base + '/settings');
    await page.evaluate(async () => { await document.fonts.ready; });
    assert.deepEqual(await page.locator('img').evaluateAll(images => images.filter(image => !image.complete || image.naturalWidth === 0).map(image => image.src)), [], 'Images loaded');
    assert.deepEqual(errors, [], `Strict runtime errors at ${viewport.width}px`);
    await context.close();
    console.log(`Strict exported browser smoke passed: ${viewport.width}px at ${prefix || '/'}`);
  }
} finally { await browser.close(); await new Promise(r => server.close(r)); }
