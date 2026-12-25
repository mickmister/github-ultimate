import { test, expect, type Page } from '@playwright/test';
import { staticPreview } from '../ui/scripts/static-preview.mts';
import { nativeFixture, remoteFixture } from './pi-web/native-fixture';
import { resolve } from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';

const evidence = process.env.DISCUSSION_CAPTURE_DIR;
const server = staticPreview(resolve('ui/dist'), '');
let origin: string;

test.beforeAll(async () => { await new Promise<void>(done => server.listen(0, '127.0.0.1', done)); origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`; });
test.afterAll(async () => { await new Promise<void>(done => server.close(() => done())); });
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';

async function startInsertion(page: Page, path: 'picker' | 'drop') {
  await page.evaluate(({ png, path }) => {
    const w = window as any;
    const file = () => new File([Uint8Array.from(atob(png), c => c.charCodeAt(0))], 'controlled.png', { type: 'image/png' });

    w.__inputStarted = false;

    if (path === 'picker') w.showOpenFilePicker = () => new Promise(resolve => {
      w.__inputStarted = true; w.__completeInput = () => resolve([{ getFile: async () => file() }]);
    });
    else {
      const data = new DataTransfer();

      data.items.add(file());
      // Gate the platform file-handle promise, not the renderer's callback.
      const platform = DataTransferItem.prototype as DataTransferItem & { getAsFileSystemHandle: () => Promise<unknown> };
      const original = platform.getAsFileSystemHandle;

      platform.getAsFileSystemHandle = function () {
        platform.getAsFileSystemHandle = original;

        return new Promise(resolve => { w.__inputStarted = true; w.__completeInput = () => resolve(null); });
      };

      document.querySelector('.excalidraw')!.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, clientX: 700, clientY: 500, dataTransfer: data }));
    }
  }, { png, path });

  if (path === 'picker') await page.getByRole('radio', { name: 'Insert image', exact: true }).locator('..').click();

  await page.waitForFunction(() => (window as any).__inputStarted === true);
}

async function background(page: Page, name: string) {
  const screenshot = await page.screenshot(evidence ? { path: resolve(evidence, `${name}.png`) } : {});
  const rgba = await page.evaluate(async base64 => {
    const image = new Image();

    image.src = `data:image/png;base64,${base64}`; await image.decode();
    const canvas = document.createElement('canvas');

    canvas.width = image.width; canvas.height = image.height;
    const context = canvas.getContext('2d')!;

    context.drawImage(image, 0, 0);

    return [...context.getImageData(1000, 900, 1, 1).data];
  }, screenshot.toString('base64'));

  expect(rgba, `${name}: final composited screenshot pixel`).toEqual([22, 27, 38, 255]);
}

for (const path of ['picker', 'drop'] as const) {
  test(`document-boundary ownership rejects delayed ${path}, preserves files and composited background`, async ({ browser }, testInfo) => {
  const alreadyOpen = false;
  const a = await browser.newContext({ colorScheme: 'light', viewport: { width: 1400, height: 1000 } }), b = await browser.newContext({ colorScheme: 'light', viewport: { width: 1400, height: 1000 }, ...(evidence ? { recordVideo: { dir: evidence } } : {}) });
  const pages = [await a.newPage(), await b.newPage()];
  const remote = remoteFixture(), original = remote.fetcher;
  const objects = new Map<string, { bytes: Uint8Array; etag: string }>();
  let version = 0;

  remote.fetcher = async (input, init) => {
    const request = new Request(input, init), key = new URL(request.url).pathname;

    if (!key.includes('/discussion-boards/')) return original(request);

    const old = objects.get(key);

    if (request.method === 'PUT') {
      if (request.headers.get('If-None-Match') === '*' && old || request.headers.has('If-Match') && request.headers.get('If-Match') !== old?.etag) return new Response(null, { status: 412 });

      const value = { bytes: new Uint8Array(await request.arrayBuffer()), etag: `"${++version}"` };

        objects.set(key, value);

        return new Response(null, { headers: { ETag: value.etag } });
    }

    return old ? new Response(request.method === 'HEAD' ? null : old.bytes.slice().buffer, { headers: { ETag: old.etag, 'Content-Length': String(old.bytes.length), 'Content-Type': 'application/json' } }) : new Response(null, { status: 404 });
  };

  const fixtures = [];

  try {
    for (const page of pages) {
      const fixture = await nativeFixture(page, origin + '/', remote, undefined, { endpoint: 'https://fixture.r2.cloudflarestorage.com/', region: 'auto' }, { transport: 'http-stream-v1', imageInput: true }, true);

        fixtures.push(fixture);
      await page.addInitScript(() => {
        (window as any).__admissionEvents = [];
        for (const type of ['pointerdown', 'pointerup', 'click']) document.addEventListener(type, event => {
          const target = event.target as HTMLElement;

          (window as any).__admissionEvents.push({ type, text: target.textContent?.slice(0, 100), x: (event as MouseEvent).clientX, y: (event as MouseEvent).clientY });
        }, true);
        (window as any).__astraAckGate = new Promise(resolve => { (window as any).__astraRelease = resolve; });
      });
      await page.route('**/board-dom-*.js', async route => {
        const response = await route.fetch(); const raw = await response.text();
        const matches = [...raw.matchAll(/await ([\w$]+\([\w$]+\.id,[\w$]+\.current,[\w$]+\))/g)];

        expect(matches).toHaveLength(1);
        const call = matches[0][1];

        await route.fulfill({ response, body: raw.replace(`await ${call}`, `await (window.__astraPauseAck?window.__astraAckGate:Promise.resolve()).then(()=>${call})`) });
      });
      await page.addInitScript(() => {
        const nativeRequest = (window as any).fixtureNativeRequest;

        (window as any).__connectionRefreshes = 0;

        (window as any).fixtureNativeRequest = async (id: string, raw: string) => {
          const result = await nativeRequest(id, raw);

          if (raw.includes('s3Connections')) (window as any).__connectionRefreshes++;

          return result;
        };

        const original = window.setInterval;

        window.setInterval = ((callback: TimerHandler, ms?: number, ...args: any[]) => {
          if (ms === 15000 && typeof callback === 'function') (window as any).__refreshConnections = callback;

          return original(callback, ms, ...args);
        }) as typeof window.setInterval;
      });
      await page.goto(fixture.url);
      await page.evaluate(({ inference, storage, workspace }) => localStorage.setItem('alohak:connections:v2', JSON.stringify({ inference, storage, workspace })), { inference: fixture.inference, storage: fixture.storage, workspace: { repository: fixture.previews.navigation.repository, workspace: fixture.previews.workspace } });
      await page.goto(origin + '/review-pilot/');
      await expect(page.getByRole('button', { name: 'Show controls', exact: true })).toBeVisible();

      if (evidence) { await mkdir(evidence, { recursive: true }); await page.screenshot({ path: resolve(evidence, `quiet-board-${fixtures.length}.png`) }); }

      await page.getByRole('button', { name: 'Show controls', exact: true }).click();
      await page.getByRole('button', { name: 'Open discussion', exact: true }).click();
      await page.getByRole('button', { name: 'Board profile: Board overwrite', exact: true }).click();
    }

    expect(fixtures[0].storage.id).not.toBe(fixtures[1].storage.id);
    const [first, second] = pages;
    const identity = await first.getByRole('textbox', { name: 'Open board identity' }).inputValue();

    await second.getByRole('textbox', { name: 'Open board identity' }).fill(identity);
    await second.getByRole('button', { name: 'Select shared board identity (then reload explicitly)' }).click();
    await first.getByRole('textbox', { name: 'Discussion comment', exact: true }).fill('Portable unsent draft from first device');
    await first.getByRole('button', { name: 'Reload remote board (retain local recovery)' }).click();
    await first.getByRole('button', { name: 'Save full board conditionally' }).click();
    await expect(first.getByText('Board saved', { exact: true })).toBeVisible();
    await second.getByRole('button', { name: 'Close discussion', exact: true }).click();
    await second.getByRole('button', { name: 'Reset…', exact: true }).click();
    await second.getByRole('button', { name: 'Replace saved pilot', exact: true }).click();
    await second.waitForTimeout(800);
    const control = await second.evaluate(() => JSON.parse(localStorage.getItem('alohak.excalidraw-pilot.v1')!).camera);

    expect(control, 'same toolbar Reset outside a stage works').toEqual({ scrollX: 30, scrollY: 30, zoom: 0.7 });
    console.log('NORMAL_RESET_CONTROL', control);
    await background(second, `${path}-explicit-reset`);

    if (path === 'picker') {
      // Real visible insertion + Undo leaves a legitimate deleted image and file.
      await startInsertion(second, 'picker');
      await second.evaluate(() => (window as any).__completeInput());
      await second.locator('.excalidraw__canvas.interactive').click({ position: { x: 700, y: 500 } });
      await expect.poll(async () => second.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('alohak.excalidraw-pilot.v1')!).files).length)).toBe(3);
      await expect(second.getByRole('button', { name: 'Undo', exact: true })).toBeEnabled();
      await second.getByRole('button', { name: 'Undo', exact: true }).click();
      await second.waitForTimeout(800);
      const deleted = await second.evaluate(() => JSON.parse(localStorage.getItem('alohak.excalidraw-pilot.v1')!));

      expect(deleted.elements.some((element: { type: string; isDeleted: boolean; boundElements: unknown }) => element.type === 'image' && element.isDeleted && element.boundElements === null)).toBe(true);
      expect(Object.keys(deleted.files)).toHaveLength(3);
    }

    await second.getByRole('button', { name: 'Fit board', exact: true }).click();
    await second.getByRole('button', { name: 'Save draft', exact: true }).click();
    await second.waitForTimeout(800);

    if (alreadyOpen) await second.getByRole('button', { name: 'Reset…', exact: true }).click();

    // Capture actual production handlers before staging, then resume their
    // queued asynchronous delivery after the scene has become provisional.
    await second.getByRole('button', { name: 'Fit board', exact: true }).evaluate(button => {
      const key = Object.keys(button).find(key => key.startsWith('__reactProps$'))!;
      const callback = (button as any)[key].onClick;

      (window as any).__queuedFit = new Promise<void>(resolve => { (window as any).__resumeFit = resolve; }).then(callback);
    });

    if (alreadyOpen) await second.getByRole('button', { name: 'Replace saved pilot', exact: true }).evaluate(button => {
      const key = Object.keys(button).find(key => key.startsWith('__reactProps$'))!;
      const callback = (button as any)[key].onClick;

      (window as any).__queuedReset = new Promise<void>(resolve => { (window as any).__resumeReset = resolve; }).then(callback);
    });

    const oldCanvas = await second.locator('.excalidraw__canvas.interactive').elementHandle();

    await startInsertion(second, path);
    await second.getByRole('button', { name: 'Open discussion', exact: true }).click();
    const beforeScene = await second.evaluate(() => localStorage.getItem('alohak.excalidraw-pilot.v1'));

    expect(beforeScene).not.toBeNull();
    let incomingScene: unknown;

    for (const [key, value] of objects) if (key.endsWith('.json') && !key.endsWith('head.json')) {
      const envelope = JSON.parse(new TextDecoder().decode(value.bytes));
      const scene = JSON.parse(beforeScene!);

        scene.camera.scrollX = 1234;
      Object.values(scene.files).forEach((file: any) => { file.version = 8; file.lastRetrieved = 456; });
      incomingScene = scene;
      envelope.payload.scene = JSON.stringify(scene); value.bytes = new TextEncoder().encode(JSON.stringify(envelope));
    }

    await second.getByRole('textbox', { name: 'Discussion comment', exact: true }).fill('Local draft before cancelled handoff');
    await second.evaluate(() => { (window as any).__astraPauseAck = true; });
    await second.getByRole('button', { name: 'Reload remote board (retain local recovery)' }).click();
    await expect(second.locator('.pilot-canvas')).toHaveAttribute('inert', '');
    console.log('BEFORE_RESET_CAMERA', JSON.parse(beforeScene!).camera);
    expect(await oldCanvas!.evaluate(node => node.isConnected), 'explicit document boundary detaches old renderer').toBe(false);
    await second.evaluate(() => (window as any).__completeInput());
    await second.waitForTimeout(1000);
    await second.getByRole('button', { name: 'Close discussion', exact: true }).click();

    // This is deliberately a rejected precondition, not an accepted Reset.
    for (const name of ['Reset…', 'Fit board', 'Arrange / attach ink', 'Pen', 'Erase', 'Document', 'Question', 'Screenshot A', 'Screenshot B', 'Save draft', 'Add selection to discussion', 'Open selected discussion']) {
      await expect(second.getByRole('button', { name, exact: true })).toBeDisabled();
    }

    if (alreadyOpen) {
      await expect(second.getByRole('button', { name: 'Replace saved pilot', exact: true })).toBeDisabled();
      await second.evaluate(async () => { (window as any).__resumeReset(); await (window as any).__queuedReset; });
    }

    await second.evaluate(async () => { (window as any).__resumeFit(); await (window as any).__queuedFit; });

    if (evidence) await second.screenshot({ path: resolve(evidence, `staged-controls-${alreadyOpen ? 'desktop' : 'phone'}.png`) });

    await second.getByRole('button', { name: 'Open discussion', exact: true }).click();
    // Re-select current profile: synchronous authority invalidation, same board.
    await second.getByRole('button', { name: /Board profile: Board overwrite/ }).click();
    await second.evaluate(() => { (window as any).__astraRelease(); });
    await expect(second.locator('.pilot-canvas')).not.toHaveAttribute('inert', '');
    await expect(second.getByRole('textbox', { name: 'Discussion comment', exact: true })).toHaveValue('Local draft before cancelled handoff');
    await expect(second.getByText('Remote board loaded', { exact: true })).toHaveCount(0);
    console.log('HOST_REJECTED', await second.getByRole('alert').allTextContents());
    await second.getByRole('button', { name: 'Close discussion', exact: true }).click();
    await second.getByRole('button', { name: 'Save draft', exact: true }).click();
    await second.waitForTimeout(1000);
    const afterScene = await second.evaluate(() => localStorage.getItem('alohak.excalidraw-pilot.v1'));

    console.log('AFTER_RESET_CAMERA', JSON.parse(afterScene!).camera);
    expect(JSON.parse(afterScene!), 'rejected async completion preserves complete prior scene AND binary dictionary').toEqual(JSON.parse(beforeScene!));
    await background(second, `${path}-cancelled-rollback`);
    await expect(second.getByRole('button', { name: 'Fit board', exact: true })).toBeEnabled();

    if (!alreadyOpen) await second.getByRole('button', { name: 'Reset…', exact: true }).click();

    await second.getByRole('button', { name: 'Replace saved pilot', exact: true }).click();
    await second.waitForTimeout(800);
    expect(await second.evaluate(() => JSON.parse(localStorage.getItem('alohak.excalidraw-pilot.v1')!).camera)).toEqual(control);
    await background(second, `${path}-reset-after-stage`);
    // Successful incoming restore uses the same supported background contract.
    await second.evaluate(() => { (window as any).__astraPauseAck = false; });
    await second.getByRole('button', { name: 'Open discussion', exact: true }).click();
    await second.getByRole('button', { name: 'Resume board polling safely', exact: true }).click();
    await second.getByRole('button', { name: 'Reload remote board (retain local recovery)' }).click();
    await expect(second.getByText('Remote board loaded', { exact: true })).toBeVisible();
    await second.getByRole('button', { name: 'Close discussion', exact: true }).click();
    await second.getByRole('button', { name: 'Save draft', exact: true }).click();
    await expect.poll(async () => second.evaluate(() => JSON.parse(localStorage.getItem('alohak.excalidraw-pilot.v1')!))).toEqual(incomingScene);
    await background(second, `${path}-successful-restore`);

    // A subsequent supported metadata update is new authority, not frozen output.
    for (const [key, value] of objects) if (key.endsWith('.json') && !key.endsWith('head.json')) {
      const envelope = JSON.parse(new TextDecoder().decode(value.bytes));
      const scene = JSON.parse(envelope.payload.scene);

      Object.values(scene.files).forEach((file: any) => { file.version = 9; delete file.lastRetrieved; });
      incomingScene = scene; envelope.payload.scene = JSON.stringify(scene);
      value.bytes = new TextEncoder().encode(JSON.stringify(envelope));
    }

    await second.getByRole('button', { name: 'Open discussion', exact: true }).click();
    await second.getByRole('button', { name: 'Reload remote board (retain local recovery)' }).click();
    await expect(second.getByText('Remote board loaded', { exact: true })).toBeVisible();
    await second.getByRole('button', { name: 'Close discussion', exact: true }).click();
    await second.getByRole('button', { name: 'Save draft', exact: true }).click();
    await expect.poll(async () => second.evaluate(() => JSON.parse(localStorage.getItem('alohak.excalidraw-pilot.v1')!))).toEqual(incomingScene);
    // Roll back from a later stage to a complete authoritative scene that now
    // carries metadata on every original, including the Undo-deleted image.
    await second.evaluate(() => {
      (window as any).__astraPauseAck = true;
      (window as any).__astraAckGate = new Promise(resolve => { (window as any).__astraRelease = resolve; });
    });
    await second.getByRole('button', { name: 'Open discussion', exact: true }).click();
    await second.getByRole('button', { name: 'Reload remote board (retain local recovery)' }).click();
    await expect(second.locator('.pilot-canvas')).toHaveAttribute('inert', '');
    // Force the maintained 15s provider poll while acknowledgement is held.
    // Unchanged connection snapshots must not dispose the active sync owner.
    const refreshes = await second.evaluate(() => (window as any).__connectionRefreshes);

    await second.evaluate(() => (window as any).__refreshConnections());
    await expect.poll(() => second.evaluate(() => (window as any).__connectionRefreshes)).toBeGreaterThan(refreshes);
    await second.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await expect(second.locator('.pilot-canvas')).toHaveAttribute('inert', '');
    await second.getByRole('button', { name: /Board profile: Board overwrite/ }).click();
    await second.evaluate(() => { (window as any).__astraRelease(); });
    await expect(second.locator('.pilot-canvas')).not.toHaveAttribute('inert', '');
    await second.getByRole('button', { name: 'Close discussion', exact: true }).click();
    await second.getByRole('button', { name: 'Save draft', exact: true }).click();
    await expect.poll(async () => second.evaluate(() => JSON.parse(localStorage.getItem('alohak.excalidraw-pilot.v1')!))).toEqual(incomingScene);
    // Positive control: identical renderer-owned path outside staging persists.
    const acceptedBefore = await second.evaluate(() => JSON.parse(localStorage.getItem('alohak.excalidraw-pilot.v1')!));

    await startInsertion(second, path);
    await second.evaluate(() => (window as any).__completeInput());

    if (path === 'picker') await second.locator('.excalidraw__canvas.interactive').click({ position: { x: 700, y: 500 } });

    await expect.poll(async () => second.evaluate(() => JSON.parse(localStorage.getItem('alohak.excalidraw-pilot.v1')!).elements.length)).toBe(acceptedBefore.elements.length + 1);
    await second.getByRole('button', { name: 'Save draft', exact: true }).click();
    const accepted = await second.evaluate(() => JSON.parse(localStorage.getItem('alohak.excalidraw-pilot.v1')!));
    const inserted = accepted.elements.find((element: { id: string }) => !acceptedBefore.elements.some((old: { id: string }) => old.id === element.id));

    expect(inserted.type).toBe('image'); expect(accepted.files[inserted.fileId].mimeType).toBe('image/png');
    for (const [id, file] of Object.entries(acceptedBefore.files)) expect(accepted.files[id]).toEqual(file);
    // Establish a real drawing/history positive control before UI changes.
    await second.getByRole('radio', { name: 'Rectangle', exact: true }).locator('..').click();
    await second.mouse.move(850, 700); await second.mouse.down(); await second.mouse.move(950, 780, { steps: 5 }); await second.mouse.up();
    await expect(second.getByRole('button', { name: 'Undo', exact: true })).toBeEnabled();
    await second.getByRole('button', { name: 'Save draft', exact: true }).click();
    await second.waitForTimeout(800);
    const beforeUI = await second.evaluate(() => JSON.parse(localStorage.getItem('alohak.excalidraw-pilot.v1')!));
    const stableCanvas = await second.locator('.excalidraw__canvas.interactive').elementHandle();

    await second.getByRole('button', { name: 'Open discussion', exact: true }).click();
    await second.getByRole('button', { name: 'Close discussion', exact: true }).click();
    await second.setViewportSize({ width: 1000, height: 1400 });
    await second.setViewportSize({ width: 1400, height: 1000 });
    expect(await stableCanvas!.evaluate(node => node.isConnected)).toBe(true);
    await expect(second.getByRole('button', { name: 'Undo', exact: true })).toBeEnabled();
    expect(await second.evaluate(() => JSON.parse(localStorage.getItem('alohak.excalidraw-pilot.v1')!).camera)).toEqual(beforeUI.camera);
    await second.getByRole('button', { name: 'Undo', exact: true }).click();
    // Pinned renderer may coalesce drop + drawing into one history entry.
    const visibleBeforeUI = beforeUI.elements.filter((element: { isDeleted: boolean }) => !element.isDeleted).length;

    await expect.poll(async () => second.evaluate(() => JSON.parse(localStorage.getItem('alohak.excalidraw-pilot.v1')!).elements.filter((element: { isDeleted: boolean }) => !element.isDeleted).length)).toBeLessThan(visibleBeforeUI);
    const undone = await second.evaluate(() => JSON.parse(localStorage.getItem('alohak.excalidraw-pilot.v1')!));

    expect(undone.files[inserted.fileId], 'original bytes retained even if image is deleted by undo').toEqual(accepted.files[inserted.fileId]);
    await second.getByRole('button', { name: 'Redo', exact: true }).click();
    await expect.poll(async () => second.evaluate(() => JSON.parse(localStorage.getItem('alohak.excalidraw-pilot.v1')!).elements.filter((element: { isDeleted: boolean }) => !element.isDeleted).length)).toBe(visibleBeforeUI);
  } finally {
    await writeFile(testInfo.outputPath('admission-physical-events-and-state.json'), JSON.stringify(await pages[1].evaluate(() => ({ events: (window as any).__admissionEvents, paused: (window as any).__astraPauseAck, inert: document.querySelector('.pilot-canvas')?.hasAttribute('inert'), body: document.body.innerText })), null, 2));
    for (const fixture of fixtures) fixture.dispose(); await a.close(); await b.close();
  }
  });
}
