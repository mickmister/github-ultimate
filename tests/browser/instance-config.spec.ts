import { chromium, expect, test, type BrowserContext, type Page } from '@playwright/test';
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { instanceDescriptor } from '../fixtures/instance-config';
import { compileInstanceDescriptor } from '../../src/instance-config';
import { pageChannel, replyChannel } from '../../src/bridge-channels';

test('packaged settings persist independent approval, verify nested metadata and deny revoke/fallback', async ({}, info) => {
  test.setTimeout(60000);
  const descriptor = instanceDescriptor(), text = compileInstanceDescriptor(descriptor);
  const profile = info.outputPath('profile'), extension = info.outputPath('extension');

  await mkdir(profile, { recursive: true });
  await cp(resolve(process.env.INSTANCE_EXTENSION_DIR ?? 'dist'), extension, { recursive: true });
  const manifest = JSON.parse(await readFile(resolve(extension, 'manifest.json'), 'utf8'));

  manifest.host_permissions.push('https://app.example.test/*');
  await writeFile(resolve(extension, 'manifest.json'), JSON.stringify(manifest));
  let context: BrowserContext | undefined;

  async function launch() {
    context = await chromium.launchPersistentContext(profile, { channel: 'chromium', headless: true, args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`, '--no-sandbox'] });
    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');

    // Synthetic endpoint only. Never contact actual identity, forge or storage.
    await worker.evaluate(({ text }) => {
      globalThis.fetch = async input => {
        if (String(input) !== 'https://app.example.test/team/pi-web/instance.json') throw new Error('Unexpected provider IO');

        return new Response(text);
      };
    }, { text });
    await context.route('https://app.example.test/**', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Instance test</title>' }));

    return worker.url().split('/')[2];
  }

  async function ask(page: Page, operation: string) {
    return page.evaluate(({ operation, pageChannel, replyChannel }) => new Promise<{ ok: boolean; result?: unknown; error?: string }>((resolve, reject) => {
      const requestId = crypto.randomUUID();
      const timeout = setTimeout(() => { window.removeEventListener('message', receive); reject(new Error('No hosted reply')); }, 5000);

      const receive = (event: MessageEvent) => {
        if (event.data?.channel !== replyChannel || event.data.requestId !== requestId) return;

        clearTimeout(timeout); window.removeEventListener('message', receive); resolve(event.data);
      };

      window.addEventListener('message', receive);
      window.postMessage({ channel: pageChannel, version: 1, requestId, request: { operation } }, location.origin);
    }), { operation, pageChannel, replyChannel });
  }

  try {
    let id = await launch();
    let settings = await context!.newPage();

    await settings.goto(`chrome-extension://${id}/connections.html`);
    await settings.getByLabel('Operator-supplied instance JSON').fill(text);
    await settings.getByRole('button', { name: 'Approve installation configuration', exact: true }).click();
    await expect(settings.locator('#instance-approvals')).toContainText('generation 1');
    expect(await settings.locator('#connections').textContent()).toContain('No connections');
    let page = await context!.newPage();

    await page.goto('https://app.example.test/team/pi-web/reviews/one/');
    expect(await ask(page, 'instanceConfiguration')).toMatchObject({ ok: true, result: descriptor });
    expect(await ask(page, 'connections')).toMatchObject({ ok: false });
    await context!.close();
    id = await launch();
    settings = await context!.newPage(); await settings.goto(`chrome-extension://${id}/connections.html`);
    await expect(settings.locator('#instance-approvals')).toContainText('generation 1');
    page = await context!.newPage(); await page.goto('https://app.example.test/team/pi-web/reviews/one/');
    expect(await ask(page, 'instanceConfiguration')).toMatchObject({ ok: true, result: descriptor });
    const outside = await context!.newPage();

    await outside.goto('https://app.example.test/other/');
    expect(await ask(outside, 'connections')).toMatchObject({ ok: false });
    await settings.getByRole('button', { name: 'Revoke installation approval', exact: true }).click();
    await expect(settings.locator('#instance-approvals')).toContainText('Revoked · generation 2');
    expect(await ask(page, 'instanceConfiguration')).toMatchObject({ ok: false });
    expect(await ask(page, 'connections')).toMatchObject({ ok: false });
  } finally { await context?.close(); }
});
