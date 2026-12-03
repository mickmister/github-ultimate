import { chromium } from '@playwright/test';
import { test, expect, videoOptions } from './capture';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

for (const kind of ['ordinary', 'explicit-multitab', 'persistent']) {
  test(`${kind}: initial failure survives passing retry`, async ({ page, browser, captureContext }, info) => {
    const profile = await mkdtemp(join(tmpdir(), 'capture-witness-'));
    let context: import('@playwright/test').BrowserContext | undefined;
    try {
      context = kind === 'ordinary' ? page.context() : kind === 'persistent'
        ? await captureContext(await chromium.launchPersistentContext(profile, { headless: true, channel: 'chromium', recordVideo: videoOptions(info), args: ['--no-sandbox', `--disable-extensions-except=${join(process.cwd(), 'dist')}`, `--load-extension=${join(process.cwd(), 'dist')}`] }))
        : await browser.newContext();
      if (kind === 'persistent') {
        const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
        expect(worker.url()).toMatch(/^chrome-extension:/);
      }
      const target = kind === 'ordinary' ? page : await context.newPage();
      await target.setContent('<h1>Finalized diagnostic witness</h1>');
      if (kind === 'explicit-multitab') await (await context.newPage()).setContent('<h1>Second tab</h1>');
      await target.evaluate(() => console.error('bounded witness error'));
      // Give the video encoder a rendered frame, not an increased assertion timeout.
      await target.screenshot();
      expect(info.retry, 'intentional initial failure').toBe(1);
    } finally { await context?.close(); await rm(profile, { recursive: true, force: true }); }
  });
}
