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
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.stack || error.message));
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    page.on('requestfailed', request => errors.push(`Request failed: ${request.url()} ${request.failure()?.errorText}`));
    page.on('response', response => { if (response.status() >= 400) errors.push(`HTTP ${response.status()}: ${response.url()}`); });
    const base = `http://127.0.0.1:${server.address().port}`;
    await page.goto(base, { waitUntil: 'networkidle' });
    const input = page.locator('textarea');
    await input.fill('Retain my draft');
    await input.press('Enter');
    await page.getByText('Select an inference connection and S3 storage in Connections.', { exact: false }).waitFor();
    assert.equal(await input.inputValue(), 'Retain my draft');
    if (viewport.width < 768) {
      await page.getByRole('button', { name: 'Open sidebar', exact: true }).click();
      await page.getByText('Preview workspace', { exact: true }).waitFor();
      await page.getByRole('button', { name: 'Close sidebar', exact: true }).last().click();
    } else {
      await page.getByRole('button', { name: 'Collapse sidebar', exact: true }).click();
    }
    for (const route of ['/settings', '/capabilities', '/attachments', '/model-picker', '/chats']) {
      await page.goto(base + route, { waitUntil: 'networkidle' });
    }
    assert.deepEqual(errors, [], `Strict runtime errors at ${viewport.width}px`);
    await context.close();
    console.log(`Strict exported browser smoke passed: ${viewport.width}px`);
  }
} finally { await browser.close(); await new Promise(r => server.close(r)); }
