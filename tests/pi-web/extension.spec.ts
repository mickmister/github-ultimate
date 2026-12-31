import { test, expect, chromium, type BrowserContext } from '@playwright/test';
import { mkdtemp, cp, readFile, writeFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, extname } from 'node:path';
import { createServer } from 'node:http';
import { remoteFixture } from './native-fixture';
import { previewFixture } from './preview-fixture';
import { parquetReadObjects } from 'hyparquet';

test('packaged extension saves and restores real Pi chats through signed versioned S3', async ({ browserName }) => {
  test.skip(browserName !== 'chromium', 'Chromium loads the packaged extension; WebKit verifies the native wire adapter.');
  test.setTimeout(120000);
  const profile = await mkdtemp(resolve(tmpdir(), 'pi-web-extension-')), remote = remoteFixture();
  const writes: string[] = [];
  let context: BrowserContext | undefined;
  let previews: ReturnType<typeof previewFixture>;
  const proxy = createServer(async (incoming, outgoing) => {
    try {
      let text = '';

      for await (const chunk of incoming) text += chunk;
      const input = JSON.parse(text);

      if (input.method === 'PUT') writes.push(decodeURIComponent(new URL(input.url).pathname.slice('/chats/'.length)));

      const response = await (new URL(input.url).hostname === 'api.github.com' ? previews.fetcher : remote.fetcher)(input.url, { method: input.method, headers: input.headers, ...(input.body ? { body: Buffer.from(input.body, 'base64') } : {}) });

      outgoing.setHeader('Content-Type', 'application/json');
      outgoing.end(JSON.stringify({ status: response.status, headers: [...response.headers], body: Buffer.from(await response.arrayBuffer()).toString('base64') }));
    } catch { outgoing.writeHead(500).end(); }
  });

  await new Promise<void>(done => proxy.listen(0, '127.0.0.1', done));
  const endpoint = `http://127.0.0.1:${(proxy.address() as { port: number }).port}/`;

  try {
    const extension = resolve(profile, 'extension');

    await cp(resolve('dist'), extension, { recursive: true });
    const manifest = JSON.parse(await readFile(resolve(extension, 'manifest.json'), 'utf8'));

    manifest.host_permissions.push('https://agent.example/*', 'https://inference.example/*', 'https://s3.us-west-004.backblazeb2.com/*', 'http://127.0.0.1/*');
    await writeFile(resolve(extension, 'manifest.json'), JSON.stringify(manifest));
    context = await chromium.launchPersistentContext(profile, { channel: 'chromium', headless: true, args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`, '--no-sandbox'] });
    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');

    await worker.evaluate(endpoint => {
      const original = globalThis.fetch.bind(globalThis);

      globalThis.fetch = async (input, init) => {
        const request = new Request(input, init);
        let binary = '';

        if (!['GET', 'HEAD'].includes(request.method)) { const bytes = new Uint8Array(await request.arrayBuffer());

          for (const byte of bytes) binary += String.fromCharCode(byte); }

        const proxy = await original(endpoint, { method: 'POST', body: JSON.stringify({ url: request.url, method: request.method, headers: [...request.headers], body: binary ? btoa(binary) : undefined }), signal: request.signal });
        const result = await proxy.json();

        return new Response(Uint8Array.from(atob(result.body), character => character.charCodeAt(0)), { status: result.status, headers: result.headers });
      };
    }, endpoint);
    const root = resolve('hosted-dist/pi-web'), base = JSON.parse(await readFile(resolve(root, 'build.json'), 'utf8')).basePath;

    previews = previewFixture(`https://agent.example${base}`);
    await worker.evaluate(async record => {
      const database = await new Promise<IDBDatabase>((resolve, reject) => { const request = indexedDB.open('github-ultimate-credentials', 4);

        request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });

      await new Promise<void>((resolve, reject) => { const transaction = database.transaction('connections', 'readwrite');

        transaction.objectStore('connections').put(record); transaction.oncomplete = () => resolve(); transaction.onerror = () => reject(transaction.error); });
      database.close();
    }, previews.record);
    await context.route('https://agent.example/**', async route => {
      const path = new URL(route.request().url()).pathname;

      if (!path.startsWith(base)) return route.fulfill({ status: 404 });

      let file = resolve(root, path.slice(base.length));

      if (file !== root && !file.startsWith(root + '/')) return route.fulfill({ status: 404 });

      try { if ((await stat(file)).isDirectory()) file = resolve(file, 'index.html');

        return route.fulfill({ path: file, contentType: ({ '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.svg': 'image/svg+xml' } as Record<string, string>)[extname(file)] }); }
      catch { return route.fulfill({ status: 404 }); }
    });
    const settings = await context.newPage();

    await settings.goto(`chrome-extension://${worker.url().split('/')[2]}/connections.html`);
    // Page preferences have their own grant, independent of GitHub/inference/S3.
    await settings.getByLabel('Page storage origin', { exact: true }).fill('https://agent.example');
    await settings.getByLabel('Page storage subpath', { exact: true }).fill(base);
    await settings.getByRole('button', { name: 'Grant page storage', exact: true }).click();
    await expect(settings.getByRole('button', { name: `Revoke page storage https://agent.example${base}`, exact: true })).toBeVisible();
    await settings.getByLabel('Inference connection name').fill('Pi model'); await settings.getByLabel('Inference URL', { exact: true }).fill('https://inference.example/chat');
    await settings.getByLabel('Inference model', { exact: true }).fill('fixture-model'); await settings.getByLabel('Inference HTTP headers').fill('{"Authorization":"Bearer private-fixture-secret"}');
    await settings.getByRole('button', { name: 'Save inference connection', exact: true }).click();
    const inference = settings.getByRole('article', { name: 'Pi model', exact: true });

    await inference.getByLabel('Inference hosted origin').fill('https://agent.example'); await inference.getByLabel('Inference hosted subpath').fill(base); await inference.getByRole('button', { name: 'Grant inference access', exact: true }).click();
    await settings.getByLabel('S3 connection name').fill('Shared chats'); await settings.getByLabel('S3 endpoint', { exact: true }).fill('https://s3.us-west-004.backblazeb2.com');
    await settings.getByLabel('S3 bucket', { exact: true }).fill('chats'); await settings.getByLabel('S3 signing region').fill('us-west-004'); await settings.getByLabel('S3 allowed key prefix').fill('workspace/');
    await settings.getByLabel('S3 access key ID').fill('private-key'); await settings.getByLabel('S3 secret access key').fill('private-s3-secret'); await settings.getByRole('button', { name: 'Save S3 connection', exact: true }).click();
    const storage = settings.getByRole('article', { name: 'Shared chats', exact: true });

    await storage.getByLabel('S3 hosted origin').fill('https://agent.example'); await storage.getByLabel('S3 hosted subpath').fill(base); await storage.getByRole('button', { name: 'Grant hosted S3 access' }).click();
    const page = await context.newPage();

    await page.goto(`https://agent.example${base}?${new URLSearchParams({ repository: previews.navigation.repository, workspace: previews.workspace })}`);
    await expect(page.getByRole('button', { name: 'New conversation', exact: true })).toBeEnabled(); await page.getByRole('button', { name: 'New conversation', exact: true }).click(); await expect(page.getByRole('status')).toContainText('Draft');
    // The packaged host exports GitHub API diagnostics independently of chats.
    // Exempt only its exact Parquet namespace, never arbitrary telemetry or writes.
    const uuid = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
    const extensionDiagnostics = new RegExp(`^workspace/telemetry/extension/\\d{4}-\\d{2}-\\d{2}/(${uuid})/([0-9a-f]{32})-${uuid}\\.parquet$`);

    const isExtensionDiagnostic = (key: string) => {
      const match = extensionDiagnostics.exec(key);

      return !!match && match[1].replaceAll('-', '') === match[2];
    };

    expect(writes.filter(key => !isExtensionDiagnostic(key))).toEqual([]);
    expect([...remote.objects.keys()].filter(key => !isExtensionDiagnostic(key))).toEqual([]);
    expect(remote.checkpoints()).toEqual([]); expect(remote.requests).toHaveLength(0);

    for (const object of remote.objects.values()) {
      expect(object.bytes).toBeDefined();
      const spans = await parquetReadObjects({ file: object.bytes!.buffer });

      expect(spans.length).toBeGreaterThan(0);
      expect(spans.map(span => span.name)).toContain('extension.api.batch');
      expect(spans.every(span => ['extension.api.batch', 'extension.http.request'].includes(String(span.name)))).toBe(true);
    }

    await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Hello through extension'); await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page.getByRole('log')).toContainText('Real Pi reply 1'); await expect(page.getByRole('status')).toHaveText('Saved to S3');
    await page.reload(); await expect(page.getByRole('log')).toContainText('Real Pi reply 1'); expect(remote.requests).toHaveLength(1);
    await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Continue after reload'); await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page.getByRole('log')).toContainText('Real Pi reply 2'); await expect(page.getByRole('status')).toHaveText('Saved to S3');
    expect(remote.requests[1].messages).toContainEqual({ role: 'assistant', content: 'Real Pi reply 1: Café 🌴' });
    expect(await page.content()).not.toMatch(/private-fixture-secret|private-s3-secret/);
    expect(new URL(page.url()).searchParams.get('checkpoint')).toContain('#versionId=');
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.getByRole('button', { name: 'Upload diagnostics to S3', exact: true }).click();
    const diagnostics = page.getByRole('textbox', { name: 'S3 diagnostics URL', exact: true });

    await expect(diagnostics).toBeVisible();
    const locator = new URL(await diagnostics.inputValue());

    expect(locator.hostname).toBe('s3.us-west-004.backblazeb2.com');
    const key = decodeURIComponent(locator.pathname.slice('/chats/'.length));

    expect(key).toContain('/telemetry/pi-client/');
    expect(locator.searchParams.get('versionId')).toBe(remote.objects.get(key)!.version);
    await page.getByRole('button', { name: 'Close settings', exact: true }).click();
    await settings.getByRole('button', { name: `Revoke S3 grant https://agent.example${base}`, exact: true }).click();
    await expect(settings.getByRole('button', { name: `Revoke S3 grant https://agent.example${base}`, exact: true })).toHaveCount(0);
    const before = remote.requests.length;
    const savedVersions = () => [...remote.objects].filter(([key]) => key.includes('/pi-sessions/')).map(([key, object]) => [key, object.version]);
    const beforeVersions = savedVersions();

    // Inference retains its independent grant. Revoking S3 blocks persistence,
    // not the agent turn, and must leave the saved checkpoint versions untouched.
    await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Continue without storage access'); await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page.getByRole('log')).toContainText('Real Pi reply 3');
    await expect(page.getByRole('alert').filter({ hasText: 'not approved' })).toBeVisible();
    expect(remote.requests).toHaveLength(before + 1); expect(savedVersions()).toEqual(beforeVersions);
  } finally { await context?.close(); await rm(profile, { recursive: true, force: true }); await new Promise<void>(done => proxy.close(() => done())); }
});
