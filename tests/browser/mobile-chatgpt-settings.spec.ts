import { expect, test, type Page } from '@playwright/test';
import { build } from 'esbuild';
import { portableDevframePlugin, assertPortableDevframeBundle } from '../../scripts/portable-devframe.mjs';
import { resolve } from 'node:path';

// Telemetry captures stay in private S3, never the CI test-results artifact.
test.use({ video: process.env.CI ? 'off' : 'on', trace: process.env.CI ? 'off' : 'retain-on-failure' });

// Executes the actual native hook/model/view with DOM leaf-control and AppState
// shims. This verifies interaction/lifecycle logic, not installed RN geometry.
async function openSettings(page: Page, entry = 'tests/browser/fixtures/mobile-chatgpt-ui.jsx') {
  const result = await build({ entryPoints: [entry], bundle: true, write: false, metafile: true, format: 'iife', jsx: 'automatic', define: { 'process.env.NODE_ENV': '"test"' }, plugins: [portableDevframePlugin, { name: 'native-settings-rehearsal', setup(builder) {
    builder.onResolve({ filter: /^react(?:\/jsx-runtime)?$/ }, args => ({ path: resolve('webapp/node_modules', args.path, args.path.includes('/') ? '../jsx-runtime.js' : 'index.js') }));
    builder.onResolve({ filter: /^react-native$/ }, () => ({ path: resolve('tests/browser/fixtures/native-ui.jsx') }));
    builder.onResolve({ filter: /^\.\/pi$/ }, args => /mobile\/(ChatGPTConnections|PiConnections)\.hooks\.ts$/.test(args.importer) ? { path: resolve('tests/browser/fixtures/mobile-chatgpt-pi.ts') } : undefined);
    builder.onResolve({ filter: /^\.\/connection-test-runtime$/ }, () => ({ path: resolve('tests/browser/fixtures/mobile-diagnostics-runtime.ts') }));
    builder.onResolve({ filter: /^\.\/telemetry$/ }, () => ({ path: resolve('tests/browser/fixtures/mobile-telemetry-runtime.ts') }));
  } }] });

  await page.route('https://native-settings.example/**', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><div id="root"></div>' }));
  assertPortableDevframeBundle(result);
  await page.goto('https://native-settings.example/'); await page.addScriptTag({ content: result.outputFiles[0].text });
}

test('native ChatGPT settings survive layout changes, pause polling in background and manage scoped connections', async ({ page }) => {
  test.setTimeout(60000);
  await openSettings(page);
  await page.getByLabel('ChatGPT connection name', { exact: true }).fill('Phone account');

  for (const [width, height] of [[390, 844], [844, 390], [820, 1180], [1180, 820], [540, 820]]) {
    await page.setViewportSize({ width, height });
    await expect(page.getByLabel('ChatGPT connection name', { exact: true })).toHaveValue('Phone account');
  }

  await page.getByRole('button', { name: 'Connect to ChatGPT', exact: true }).click();
  await expect(page.getByText('NATIVE-1234', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Open ChatGPT verification' }).click();
  await expect.poll(() => page.evaluate(() => (window as any).__verificationURL)).toBe('https://auth.openai.com/codex/device');
  await page.evaluate(() => (window as any).__appState('background'));
  await expect(page.getByText('NATIVE-1234', { exact: true })).toHaveCount(0);
  const polls = await page.evaluate(() => (window as any).__chatgptFixture.state.polls);

  await page.waitForTimeout(1300);
  expect(await page.evaluate(() => (window as any).__chatgptFixture.state.polls)).toBe(polls);
  await page.evaluate(() => { (window as any).__chatgptFixture.state.approved = true; (window as any).__appState('active'); });
  await expect(page.getByText('ChatGPT · connected', { exact: true })).toBeVisible();
  await page.getByLabel('ChatGPT model: Phone account', { exact: true }).fill('new-model');
  await page.getByRole('button', { name: 'Save ChatGPT model: Phone account', exact: true }).click();
  await expect(page.getByText('Codex Responses · new-model', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Test inference (small model request) connection', exact: true }).click();
  await expect(page.getByText(/FAIL · Deployment grant/)).toBeVisible();
  await page.getByRole('button', { name: 'Grant ChatGPT access: Phone account', exact: true }).click();
  await page.getByRole('button', { name: 'Test inference (small model request) connection', exact: true }).click();
  await expect(page.getByText(/PASS · Inference model request/)).toBeVisible();
  const revoke = page.getByRole('button', { name: 'Revoke ChatGPT access: Phone account https://agent.example/pi-web/', exact: true });

  await expect(revoke).toBeVisible(); await revoke.click(); await expect(revoke).toHaveCount(0);
  await page.getByRole('button', { name: 'Disconnect ChatGPT: Phone account', exact: true }).click();
  await expect(page.getByText('ChatGPT · disconnected', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Remove ChatGPT connection: Phone account', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Sign in to ChatGPT: Phone account', exact: true })).toHaveCount(0);
});

test('native S3 cards expose saved settings, retain credentials on edit and distinguish read tests from explicit writes', async ({ page }) => {
  await openSettings(page, 'tests/browser/fixtures/mobile-pi-settings-ui.jsx');
  await expect(page.getByText('Endpoint: https://account.r2.cloudflarestorage.com/', { exact: true })).toBeVisible();
  await expect(page.getByText('Region: auto · Addressing: path-style', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Edit S3 connection: Saved R2', exact: true }).click();
  await expect(page.getByLabel('S3 endpoint', { exact: true })).toHaveValue('https://account.r2.cloudflarestorage.com/');
  await expect(page.getByLabel('S3 access key', { exact: true })).toHaveValue('');
  await expect(page.getByLabel('S3 secret key', { exact: true })).toHaveValue('');

  for (const [width, height] of [[390, 844], [844, 390], [820, 1180], [1180, 820], [540, 820]]) {
    await page.setViewportSize({ width, height });
    await expect(page.getByLabel('S3 bucket', { exact: true })).toHaveValue('chats');
  }

  await page.getByRole('button', { name: 'Save S3 changes', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Cancel S3 edit', exact: true })).toHaveCount(0);
  await page.evaluate(() => { (window as any).__chatgptFixture.state.s3Status = 501; });
  await page.getByRole('button', { name: 'Test S3 connection', exact: true }).click();
  await expect(page.getByText(/FAIL · S3 ListObjectsV2: S3 returned HTTP 501 during ListObjectsV2 \(NotImplemented\)/)).toBeVisible();
  await page.evaluate(() => { (window as any).__chatgptFixture.state.s3Status = 0; });
  await page.getByRole('button', { name: 'Test S3 connection', exact: true }).click();
  await expect(page.getByText(/PASS · S3 ListObjectsV2/)).toBeVisible();
  expect(await page.evaluate(() => (window as any).__chatgptFixture.state.s3Writes)).toBe(0);
  await page.getByRole('button', { name: 'Test S3 save/readback', exact: true }).click();
  await expect(page.getByText(/PASS · S3 save\/readback/)).toBeVisible();
  expect(await page.evaluate(() => (window as any).__chatgptFixture.state.s3Writes)).toBe(1);
  await expect(page.locator('body')).not.toContainText('PRIVATE_SECRET');
  await expect(page.locator('body')).not.toContainText('PRIVATE_ACCESS');
  await page.evaluate(() => { (window as any).__chatgptFixture.state.holdS3 = true; });
  await page.getByRole('button', { name: 'Test S3 connection', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Testing connection…', exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => (window as any).__chatgptFixture.state.s3Waiting)).toBe(true);
  await page.evaluate(() => { (window as any).__appState('background'); (window as any).__chatgptFixture.releaseS3(); });
  await expect(page.getByText(/SKIP · Test interrupted/)).toBeVisible();
  await page.evaluate(() => (window as any).__appState('active'));
  await expect(page.getByRole('button', { name: 'Test S3 connection', exact: true })).toBeEnabled();
  await expect(page.getByText(/PASS · S3 ListObjectsV2/)).toHaveCount(0);
});

test('late native sign-in responses stay hidden in background and pending login resumes after settings reopen', async ({ page }) => {
  await openSettings(page);
  await page.evaluate(() => { (window as any).__chatgptFixture.state.holdCode = true; });
  await page.getByRole('button', { name: 'Connect to ChatGPT', exact: true }).click();
  await expect(page.getByText('ChatGPT · disconnected', { exact: true })).toBeVisible();
  await page.evaluate(() => { (window as any).__appState('background'); (window as any).__chatgptFixture.releaseCode(); });
  await expect(page.getByText('ChatGPT · connecting', { exact: true })).toBeVisible();
  await expect(page.getByText('NATIVE-1234', { exact: true })).toHaveCount(0);
  await page.evaluate(() => (window as any).__settingsVisible(false));
  await expect(page.getByRole('button', { name: 'Connect to ChatGPT', exact: true })).toHaveCount(0);
  await page.evaluate(() => { (window as any).__settingsVisible(true); (window as any).__appState('active'); });
  await expect(page.getByText('NATIVE-1234', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Cancel ChatGPT sign-in: ChatGPT', exact: true }).click();
  await expect(page.getByText('ChatGPT · disconnected', { exact: true })).toBeVisible();
  await expect(page.getByText('NATIVE-1234', { exact: true })).toHaveCount(0);
});

test('native telemetry defaults on, exports a real Parquet batch and can be disabled', async ({ page }, testInfo) => {
  await openSettings(page, 'tests/browser/fixtures/mobile-pi-settings-ui.jsx');
  await expect(page.getByLabel('Collect and upload API diagnostics')).toBeChecked();
  await expect(page.getByText(/Parquet destination: Saved R2/)).toBeVisible();

  for (const [width, height] of [[390, 844], [844, 390], [820, 1180], [1180, 820], [540, 820]]) {
    await page.setViewportSize({ width, height });
    await expect(page.getByLabel('Collect and upload API diagnostics')).toBeChecked();

    if (!process.env.CI) await page.screenshot({ path: testInfo.outputPath(`mobile-diagnostics-controlled-dom-${width}x${height}.png`) });
  }

  await page.getByRole('button', { name: 'Upload mobile diagnostics now', exact: true }).click();
  await expect(page.getByText(/Parquet destination: Saved R2 · saved/)).toBeVisible();
  await expect(page.getByText(/Last export: .*telemetry\/mobile\/.*\.parquet/)).toBeVisible();
  await page.getByLabel('Collect and upload API diagnostics').uncheck();
  await expect(page.getByRole('button', { name: 'Upload mobile diagnostics now', exact: true })).toBeDisabled();
  await page.evaluate(() => { (window as any).__settingsVisible(false); });
  await page.evaluate(() => { (window as any).__settingsVisible(true); });
  await expect(page.getByLabel('Collect and upload API diagnostics')).not.toBeChecked();
});
