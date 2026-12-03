import { test as base, expect, type BrowserContext, type TestInfo, type Page } from '@playwright/test';
import { mkdir, rm, writeFile } from 'node:fs/promises';

/** Own every context until media is finalized, including contexts closed by a test. */
export const test = base.extend<{ captureContext: (context: BrowserContext) => Promise<BrowserContext>; captureAll: void }>({
  captureContext: async ({}, use, info) => {
    let mediaFailed = false;
    const entries: { context: BrowserContext; finish: () => Promise<void>; directory: string }[] = [];
    await use(async context => {
      const directory = info.outputPath(`context-${entries.length}`);
      await mkdir(directory, { recursive: true });
      await writeFile(`${directory}/identity.json`, JSON.stringify({ source: process.env.PI_BROWSER_SOURCE, run: process.env.PI_BROWSER_RUN, attempt: process.env.GITHUB_RUN_ATTEMPT ?? '1', project: info.project.name, test: info.testId, title: info.titlePath, retry: info.retry, repeatEachIndex: info.repeatEachIndex }));
      const messages: { kind: string; text: string }[] = [], pages = new Set<Page>();
      const log = (kind: string, text: string) => { if (messages.length < 100) messages.push({ kind, text: text.slice(0, 2000) }); };
      const watch = (page: Page) => {
        if (pages.has(page)) return;
        pages.add(page);
        page.on('console', message => log(`console:${message.type()}`, message.text()));
        page.on('pageerror', error => log('pageerror', error.message));
      };
      context.pages().forEach(watch); context.on('page', watch);
      await context.tracing.start({ screenshots: true, snapshots: true, sources: false }).catch(() => log('capture', 'trace start unavailable'));
      const close = context.close.bind(context);
      let finished: Promise<void> | undefined;
      const finish = () => finished ??= (async () => {
        let index = 0;
        for (const page of pages) {
          if (!page.isClosed()) await page.screenshot({ path: `${directory}/page-${index++}.png`, timeout: 3000 }).catch(() => log('capture', 'screenshot unavailable'));
        }
        await context.tracing.stop({ path: `${directory}/trace.zip` }).catch(() => log('capture', 'trace unavailable'));
        index = 0;
        // Register downloads before closing a persistent context: its browser
        // connection disappears on close. Await them only after close finalizes.
        const media = [...pages].map(page => {
          const video = page.video();
          return video?.saveAs(`${directory}/page-${index++}.webm`).catch(error => { mediaFailed = true; log('capture', String(error)); });
        });
        await close();
        await Promise.all(media);
        await writeFile(`${directory}/console.json`, JSON.stringify(messages));
      })();
      context.close = async () => { await finish(); };
      entries.push({ context, finish, directory });
      return context;
    });
    for (const entry of entries) {
      await writeFile(`${entry.directory}/errors.json`, JSON.stringify({ status: info.status, errors: info.errors.slice(0, 10).map(error => ({ message: error.message?.slice(0, 16000), stack: error.stack?.slice(0, 16000) })) }));
      try { await entry.finish(); } catch { await writeFile(`${entry.directory}/capture-error.json`, JSON.stringify({ status: 'finalization-failed' })); }
      if (info.status === 'passed') await rm(entry.directory, { recursive: true, force: true });
    }
    // Preserve originals on failed attempts as a fallback if saving any media failed.
    if (!mediaFailed) await rm(info.outputPath('raw-video'), { recursive: true, force: true });
  },
  captureAll: [async ({ browser, captureContext }, use, info) => {
    const original = browser.newContext.bind(browser);
    browser.newContext = async options => captureContext(await original({ ...options, recordVideo: { dir: info.outputPath('raw-video') } }));
    try { await use(); } finally { browser.newContext = original; }
  }, { auto: true }],
});
export { expect };
export function videoOptions(info: TestInfo) { return { dir: info.outputPath('raw-video') }; }
