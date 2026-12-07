import { test, expect } from '@playwright/test';
import { createServer, type Server } from 'node:http';
import { readFile, stat, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { resolve, extname, sep, join } from 'node:path';
import { publish } from '../../scripts/screenshot-summary/publish';
import { createHash } from 'node:crypto';
let server: Server, origin: string, base: string;
const root = resolve('hosted-dist/pi-web');
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWQAAAABJRU5ErkJggg==', 'base64');
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
test.beforeAll(async () => {
  base = JSON.parse(await readFile(join(root, 'build.json'), 'utf8')).basePath;
  const types: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
  server = createServer(async (req, res) => {
    const pathname = new URL(req.url!, 'http://localhost').pathname;
    const path = resolve(root, pathname.slice(base.length));
    if (!pathname.startsWith(base) || path !== root && !path.startsWith(root + sep)) { res.writeHead(404).end(); return; }
    try { const file = (await stat(path)).isDirectory() ? join(path, 'index.html') : path; res.writeHead(200, { 'Content-Type': types[extname(file)] ?? 'application/octet-stream' }).end(await readFile(file)); } catch { res.writeHead(404).end(); }
  });
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done)); origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
test.afterAll(async () => { await new Promise<void>(done => server.close(() => done())); });
test('production gallery verifies private image bytes, filters, navigates, copies links and downloads Markdown', async ({ page, context }) => {
  const directory = await mkdtemp(join(process.env.HOME!, 'gallery-browser-'));
  const objects: Record<string, { key: string; size: number; contentType: string; base64: string; versionId: string }> = {};
  try {
    const file = `one-${sha(png)}.png`; await writeFile(join(directory, file), png);
    await writeFile(join(directory, 'catalog.md'), '# local');
    const common = { size: 'phone', orientation: 'portrait', theme: 'light', width: 390, height: 844 };
    const source = 'a'.repeat(40);
    await writeFile(join(directory, 'manifest.json'), JSON.stringify({ status: 'partial', metadata: { sourceRevision: source, generatedAt: '2026-01-01T00:00:00.000Z' }, captures: [
      { ...common, story: { id: 'one--ok', title: 'One', name: 'OK' }, status: 'success', file, bytes: png.length, sha256: sha(png) },
      { ...common, theme: 'dark', story: { id: 'two--failed', title: 'Two', name: 'Failure' }, status: 'failed', error: 'fixture render failure' },
    ] }));
    const value = await publish(directory, { source, repository: 'mickmister/github-ultimate', branch: 'feature/a', storybook: 'root', runId: '23', runNumber: 23, attempt: 1, sourceTime: '2026-01-01T00:00:00.000Z' }, `${origin}${base}screenshots/`, 'approved/', async (key, bytes, contentType) => {
      objects[key] = { key, size: bytes.length, contentType, base64: Buffer.from(bytes).toString('base64'), versionId: 'version-1' };
      return { key, bytes: bytes.length, sha256: sha(bytes), versionId: 'version-1' };
    });
    const { pageChannel, replyChannel, hostedRelayRevision } = await import('../../src/bridge-channels');
    const id = crypto.randomUUID(), revision = crypto.randomUUID();
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.addInitScript(({ objects, id, revision, pageChannel, replyChannel, hostedRelayRevision }) => {
      window.addEventListener('message', event => {
        const message = event.data; if (message?.channel !== pageChannel) return;
        const r = message.request; let result: unknown, error: string | undefined;
        if (r.operation === 's3Capabilities') result = { capabilities: ['s3ObjectBrowser'] };
        else if (r.operation === 's3Connections') result = [{ id, revision, name: 'Authorized fixture', prefix: 'approved/', allowRead: true, endpoint: 'https://s3.example.test' }];
        else if (r.operation === 's3Read') { result = objects[r.key]; if (!result) error = 'Historical data missing'; }
        else error = 'Unsupported fixture operation';
        window.postMessage({ channel: replyChannel, relayRevision: hostedRelayRevision, version: 1, requestId: message.requestId, ok: !error, result, error }, location.origin);
      });
    }, { objects, id, revision, pageChannel, replyChannel, hostedRelayRevision });
    await page.goto(value.batchURL, { waitUntil: 'domcontentloaded' });
    await page.getByLabel('Private destination').selectOption(id);
    await expect(page.getByRole('article')).toHaveCount(2);
    await page.getByRole('button', { name: 'Load verified image' }).click();
    await expect(page.getByRole('img')).toBeVisible();
    expect(await page.getByRole('img').getAttribute('src')).toMatch(/^blob:/);
    await page.getByRole('button', { name: 'Copy batch URL' }).click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(value.batchURL);
    const download = page.waitForEvent('download'); await page.getByRole('button', { name: 'Download Markdown' }).click();
    expect((await download).suggestedFilename()).toContain(value.publication);
    await page.getByLabel('theme', { exact: true }).selectOption('dark');
    await expect(page.getByRole('article')).toHaveCount(1); await expect(page.getByRole('article')).toContainText('fixture render failure');
    await expect(page.getByRole('img')).toHaveCount(0);
    await page.getByLabel('theme', { exact: true }).selectOption('');
    await page.getByRole('searchbox').fill('one--ok'); await expect(page.getByRole('article')).toHaveCount(1);
    const storyURL = value.captures[0].storyURL;
    await page.goto(storyURL); await page.getByLabel('Private destination').selectOption(id);
    await expect(page.getByRole('article')).toHaveCount(1);
    await expect(page.getByRole('img')).toHaveCount(0);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
