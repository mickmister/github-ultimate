import { chromium } from '@playwright/test';
import { createServer } from 'node:http';
import { readFile, readdir } from 'node:fs/promises';
import { resolve, extname } from 'node:path';
import assert from 'node:assert/strict';
const root = resolve('dist');
let basePath = '';
try { basePath = JSON.parse(await readFile(resolve(root, 'build.json'), 'utf8')).basePath || ''; } catch (error) { if (error.code !== 'ENOENT') throw error; }
const server = createServer(async (req, res) => {
  try {
    let path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    if (basePath && !path.startsWith(basePath + '/')) throw Error('Outside preview base');
    path = path.slice(basePath.length);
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
    const base = `http://127.0.0.1:${server.address().port}${basePath}`;
    await page.goto(base + '/', { waitUntil: 'networkidle' });
    const input = page.locator('textarea');
    await input.focus();
    await input.press('Enter');
    assert.equal(await input.evaluate(el => el === document.activeElement), true);
    await input.fill('   ');
    await input.press('Enter');
    assert.equal(await input.inputValue(), '   ');
    assert.equal(await input.evaluate(el => el === document.activeElement), true);
    await input.fill('line one');
    await input.press('Shift+Enter');
    assert.equal(await input.inputValue(), 'line one\n');
    assert.equal(await input.evaluate(el => el === document.activeElement), true);
    await input.evaluate(el => el.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true })));
    await input.press('Enter');
    assert.equal(await input.evaluate(el => el === document.activeElement), true);
    assert.match(await input.inputValue(), /line one/);
    await input.evaluate(el => el.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true })));
    await input.fill('Hello fixture');
    await input.press('Enter');
    await page.getByText('Hello fixture', { exact: true }).waitFor();
    assert.equal(await input.evaluate(el => el === document.activeElement), false);
    await input.fill('draft during generation');
    await input.press('Enter');
    assert.equal(await input.inputValue(), 'draft during generation');
    assert.equal(await input.evaluate(el => el === document.activeElement), true);
    await page.getByText('Hope that helps!', { exact: false }).waitFor({ timeout: 20000 });
    await input.fill('Sent using Send');
    await page.getByRole('button', { name: 'Send message', exact: true }).click();
    await page.getByText('Sent using Send', { exact: true }).waitFor();
    assert.equal(await input.evaluate(el => el === document.activeElement), false);
    await page.getByText('The most important thing is to start simple and iterate.', { exact: false }).waitFor({ timeout: 20000 });
    await input.focus();
    assert.equal(await input.evaluate(el => el === document.activeElement), true);
    if (viewport.width < 768) {
      await page.getByRole('button', { name: 'Open sidebar', exact: true }).click();
      await page.getByText('Preview workspace', { exact: true }).waitFor();
      await page.getByRole('button', { name: 'Close sidebar', exact: true }).last().click();
    } else {
      await page.getByRole('button', { name: 'Collapse sidebar', exact: true }).click();
    }
    // Exercise every exported document, including route-group aliases and sitemap.
    const routes = (await readdir(root, { recursive: true })).filter(path => path.endsWith('.html')).map(path => path === 'index.html' ? '/' : '/' + path.slice(0, -5));
    for (const route of routes) {
      await page.goto(base + route, { waitUntil: 'networkidle' });
      await page.reload({ waitUntil: 'networkidle' });
    }
    assert.deepEqual(errors, [], `Strict runtime errors at ${viewport.width}px`);
    await context.close();
    console.log(`Strict exported browser smoke passed: ${viewport.width}px`);
  }
} finally { await browser.close(); await new Promise(r => server.close(r)); }
