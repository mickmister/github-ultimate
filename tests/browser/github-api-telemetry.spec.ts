import { test, expect, chromium } from '@playwright/test';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { parquetReadObjects } from 'hyparquet';

// Local captures are retained privately. CI must not attach trace metadata.
test.use({ trace: process.env.CI ? 'off' : 'retain-on-failure' });

test('packaged extension exports GitHub API telemetry by default and persists opt-out across restart', async ({}, testInfo) => {
  test.setTimeout(120000);
  const profile = await mkdtemp(resolve(tmpdir(), 'ghu-api-telemetry-')), extension = resolve(profile, 'extension');

  execFileSync(process.execPath, ['scripts/build.mjs'], { env: { ...process.env, GHU_EXTENSION_OUTDIR: extension }, stdio: 'pipe', timeout: 30000 });
  const manifest = JSON.parse(await readFile(resolve(extension, 'manifest.json'), 'utf8'));

  manifest.host_permissions.push('https://telemetry.example.test/*');
  await writeFile(resolve(extension, 'manifest.json'), JSON.stringify(manifest));
  const launch = () => chromium.launchPersistentContext(profile, { channel: 'chromium', headless: true, timeout: 15000, ...(!process.env.CI ? { recordVideo: { dir: testInfo.outputPath('video'), size: { width: 1000, height: 800 } } } : {}), viewport: { width: 1000, height: 800 }, args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`, '--no-sandbox'] });
  let context = await launch();


  try {
    let worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker', { timeout: 15000 });
    const extensionId = worker.url().split('/')[2];

    let page = await context.newPage();

    page.setDefaultTimeout(10000);

    await page.goto(`chrome-extension://${extensionId}/connections.html`);
    await expect(page.getByLabel('Collect and upload GitHub API diagnostics')).toBeChecked();
    await page.getByLabel('S3 connection name').fill('Controlled private telemetry');
    await page.getByLabel('S3 endpoint', { exact: true }).fill('https://telemetry.example.test');
    await page.getByLabel('S3 bucket', { exact: true }).fill('private-bucket');
    await page.getByLabel('S3 access key ID').fill('FIXTURE_ACCESS');
    await page.getByLabel('S3 secret access key').fill('FIXTURE_SECRET');
    await page.getByRole('button', { name: 'Save S3 connection', exact: true }).click();
    await expect(page.locator('#s3-status')).toContainText('saved');
    await worker.evaluate(() => {
      (globalThis as any).__telemetryWrites = [];

      globalThis.fetch = async (input, init) => {
        const url = new URL(input instanceof Request ? input.url : String(input));

        if (url.hostname === 'telemetry.example.test') {
          const request = input as Request;

          (globalThis as any).__telemetryWrites.push({ url: url.href, auth: request.headers.has('authorization'), bytes: Array.from(new Uint8Array(await request.arrayBuffer())) });

          return new Response(null);
        }

        if (url.hostname === 'github.com') return Response.json({ device_code: 'FIXTURE_DEVICE', user_code: 'TEST-CODE', verification_uri: 'https://github.com/login/device', expires_in: 900, interval: 5 });

        throw Error(`Unexpected test origin ${url.origin}`);
      };
    });
    await page.getByLabel('Name', { exact: true }).fill('Controlled GitHub App');
    await page.getByLabel('App ID', { exact: true }).fill('12345');
    await page.getByLabel('Public Client ID').fill('FixtureClient');
    await page.getByRole('button', { name: 'Add connection', exact: true }).click();
    await page.getByRole('button', { name: 'Sign in with device code', exact: true }).click();
    await expect(page.getByText(/Enter code TEST-CODE on GitHub/)).toBeVisible();
    await expect.poll(() => worker.evaluate(() => (globalThis as any).__telemetryWrites.length)).toBe(1);
    const writes = await worker.evaluate(() => (globalThis as any).__telemetryWrites as { url: string; auth: boolean; bytes: number[] }[]);

    expect(writes).toHaveLength(1); expect(writes[0].auth).toBe(true);
    expect(writes[0].url).toContain('/private-bucket/telemetry/extension/');
    const rows = await parquetReadObjects({ file: Uint8Array.from(writes[0].bytes).buffer });

    expect(rows).toHaveLength(2); expect(rows[1]).toMatchObject({ name: 'extension.http.request', status_code: 1 });
    await page.reload();
    await page.getByRole('heading', { name: 'GitHub API diagnostics' }).scrollIntoViewIfNeeded();

    if (!process.env.CI) await page.locator('section[aria-labelledby="diagnostics-heading"]').screenshot({ path: testInfo.outputPath('extension-diagnostics-controlled.png') });

    await page.getByLabel('Collect and upload GitHub API diagnostics').uncheck();
    await page.getByRole('button', { name: 'Save diagnostics settings', exact: true }).click();
    await expect(page.locator('#s3-status')).toContainText('preference saved');
    await context.close(); context = await launch();
    worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
    page = await context.newPage();
    await page.goto(`chrome-extension://${extensionId}/connections.html`);
    await expect(page.getByLabel('Collect and upload GitHub API diagnostics')).not.toBeChecked();
    await expect(page.locator('#diagnostics-settings')).toContainText('disabled');
    await page.getByRole('heading', { name: 'GitHub API diagnostics' }).scrollIntoViewIfNeeded();

    if (!process.env.CI) await page.locator('section[aria-labelledby="diagnostics-heading"]').screenshot({ path: testInfo.outputPath('extension-opt-out-after-restart-controlled.png') });
  } finally { await context.close(); }
});
