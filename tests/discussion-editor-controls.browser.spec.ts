import { test, expect } from '@playwright/test';
import { staticPreview } from '../ui/scripts/static-preview.mts';
import { nativeFixture, remoteFixture } from './pi-web/native-fixture';
import { resolve } from 'node:path';
import { mkdir } from 'node:fs/promises';

const evidence = process.env.DISCUSSION_CAPTURE_DIR;
const server = staticPreview(resolve('ui/dist'), '');
let origin: string;

test.beforeAll(async () => { await new Promise<void>(done => server.listen(0, '127.0.0.1', done)); origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`; });
test.afterAll(async () => { await new Promise<void>(done => server.close(() => done())); });

for (const alreadyOpen of [false, true]) {
  test(`staged editor rejects mutations and Reset works afterward (confirmation already open: ${alreadyOpen})`, async ({ browser }) => {
  const a = await browser.newContext({ viewport: { width: 1400, height: 1000 } }), b = await browser.newContext({ viewport: alreadyOpen ? { width: 1400, height: 1000 } : { width: 390, height: 844 }, ...(evidence ? { recordVideo: { dir: evidence } } : {}) });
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
      await page.addInitScript(() => { (window as any).__astraAckGate = new Promise(resolve => { (window as any).__astraRelease = resolve; }); });
      await page.route('**/board-dom-*.js', async route => {
        const response = await route.fetch(); const raw = await response.text();
        const matches = [...raw.matchAll(/await ([\w$]+\([\w$]+\.id,[\w$]+\.current,[\w$]+\))/g)];

        expect(matches).toHaveLength(1);
        const call = matches[0][1];

        await route.fulfill({ response, body: raw.replace(`await ${call}`, `await (window.__astraPauseAck?window.__astraAckGate:Promise.resolve()).then(()=>${call})`) });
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

    await second.getByRole('button', { name: 'Open discussion', exact: true }).click();
    const beforeScene = await second.evaluate(() => localStorage.getItem('alohak.excalidraw-pilot.v1'));

    expect(beforeScene).not.toBeNull();

    for (const [key, value] of objects) if (key.endsWith('.json') && !key.endsWith('head.json')) {
      const envelope = JSON.parse(new TextDecoder().decode(value.bytes));
      const scene = JSON.parse(envelope.payload.scene);

        scene.camera.scrollX = 1234;
      envelope.payload.scene = JSON.stringify(scene); value.bytes = new TextEncoder().encode(JSON.stringify(envelope));
    }

    await second.getByRole('textbox', { name: 'Discussion comment', exact: true }).fill('Local draft before cancelled handoff');
    await second.evaluate(() => { (window as any).__astraPauseAck = true; });
    await second.getByRole('button', { name: 'Reload remote board (retain local recovery)' }).click();
    await expect(second.locator('.pilot-canvas')).toHaveAttribute('inert', '');
    console.log('BEFORE_RESET_CAMERA', JSON.parse(beforeScene!).camera);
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
    expect(JSON.parse(afterScene!), 'rejected controls preserve complete prior scene').toEqual(JSON.parse(beforeScene!));
    await expect(second.getByRole('button', { name: 'Fit board', exact: true })).toBeEnabled();

    if (!alreadyOpen) await second.getByRole('button', { name: 'Reset…', exact: true }).click();

    await second.getByRole('button', { name: 'Replace saved pilot', exact: true }).click();
    await second.waitForTimeout(800);
    expect(await second.evaluate(() => JSON.parse(localStorage.getItem('alohak.excalidraw-pilot.v1')!).camera)).toEqual(control);

    if (evidence) await second.screenshot({ path: resolve(evidence, `reset-after-stage-${alreadyOpen ? 'desktop' : 'phone'}.png`) });
  } finally { for (const fixture of fixtures) fixture.dispose(); await a.close(); await b.close(); }
  });
}
