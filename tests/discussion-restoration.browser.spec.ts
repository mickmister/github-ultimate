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

for (const boundary of ['normal', 'permission', 'acknowledgement', 'supersession'] as const) {
  test(`two real clients preserve complete scene and draft across ${boundary}`, async ({ browser }) => {
  const a = await browser.newContext({ viewport: { width: 1400, height: 1000 } }), b = await browser.newContext({ viewport: { width: 390, height: 844 }, ...(evidence ? { recordVideo: { dir: evidence } } : {}) });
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

      if (boundary !== 'normal') {
        await page.addInitScript(() => {
          const w = window as unknown as { delayed: boolean; releaseBoundary: () => void; boundaryGate: Promise<void> };

          w.boundaryGate = new Promise<void>(resolve => { w.releaseBoundary = resolve; });
        });
        // Insert only a delivery delay into the compiled production transaction.
        await page.route('**/board-dom-*.js', async route => {
          const response = await route.fetch(), raw = await response.text();
          const pattern = boundary === 'permission'
            ? /await ([\w$]+\([\w$]+\.id\))\|\|/g
            : /await ([\w$]+\([\w$]+\.id,[\w$]+\.current,[\w$]+\))/g;
          const matches = [...raw.matchAll(pattern)];

            expect(matches).toHaveLength(1);
          const call = matches[0][1];

          await route.fulfill({ response, body: raw.replace(`await ${call}`, `await (window.delayed?window.boundaryGate:Promise.resolve()).then(()=>${call})`) });
        });
      }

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
    const beforeScene = await second.evaluate(() => localStorage.getItem('alohak.excalidraw-pilot.v1'));

    await second.getByRole('textbox', { name: 'Discussion comment', exact: true }).fill('Meaningful local recovery draft');

    for (const [key, object] of objects) {
      if (key.endsWith('/head.json')) continue;

      const incoming = JSON.parse(new TextDecoder().decode(object.bytes));
      const scene = JSON.parse(incoming.payload.scene);

        scene.camera.scrollX = 1234;
      incoming.payload.scene = JSON.stringify(scene); object.bytes = new TextEncoder().encode(JSON.stringify(incoming));
    }

    if (boundary !== 'normal') await second.evaluate(() => { (window as unknown as { delayed: boolean }).delayed = true; });

    await second.getByRole('button', { name: 'Reload remote board (retain local recovery)' }).click();

    if (boundary !== 'normal') {
      if (boundary !== 'permission') await expect(second.locator('.pilot-canvas')).toHaveAttribute('inert', '');
      else await second.waitForTimeout(300);

      if (boundary === 'supersession') {
        // A newer transaction stages only after the old effect releases its stage.
        await second.getByRole('button', { name: 'Reload remote board (retain local recovery)' }).click();
        await second.waitForTimeout(300);
        await expect(second.locator('.pilot-canvas')).toHaveAttribute('inert', '');
      }

      await second.getByRole('button', { name: /Board profile: Board overwrite/ }).click();
      await second.evaluate(() => { (window as unknown as { releaseBoundary: () => void }).releaseBoundary(); });
      await expect(second.locator('.pilot-canvas')).not.toHaveAttribute('inert', '');
      await expect(second.getByRole('textbox', { name: 'Discussion comment', exact: true })).toHaveValue('Meaningful local recovery draft');
      await expect(second.getByText('Remote board loaded', { exact: true })).toHaveCount(0);

      if (evidence) await second.screenshot({ path: resolve(evidence, `cancelled-${boundary}-local-controlled.png`) });

      await second.getByRole('button', { name: 'Close discussion', exact: true }).click();
      await second.getByRole('button', { name: 'Save draft', exact: true }).click();
      await second.waitForTimeout(800);
      expect(JSON.parse((await second.evaluate(() => localStorage.getItem('alohak.excalidraw-pilot.v1')))!), 'complete scene, notes, files and camera retained').toEqual(JSON.parse(beforeScene!));

      return;
    }

    await expect(second.getByRole('textbox', { name: 'Discussion comment', exact: true })).toHaveValue('Portable unsent draft from first device');
    const recovery = await second.evaluate(id => JSON.parse(localStorage.getItem(`alohak.board-recovery:${id}`)!), identity);

    expect(recovery.draft.text).toBe('Meaningful local recovery draft');
    expect(JSON.parse(recovery.scene)).toEqual(JSON.parse(beforeScene!));
    const revision = [...objects].find(([key]) => key.endsWith('.json') && !key.endsWith('head.json'))!;
    const envelope = JSON.parse(new TextDecoder().decode(revision[1].bytes));

    expect(envelope.payload.version).toBe(2); expect(JSON.parse(envelope.payload.scene).notes).toBeDefined(); expect(JSON.parse(envelope.payload.scene).camera).toBeDefined();
    expect(envelope.payload.draft.destination.kind).toBe('new'); expect(JSON.stringify(envelope)).not.toContain(fixtures[0].storage.id);
    await first.getByRole('textbox', { name: 'Discussion comment', exact: true }).fill('Remote winner');
    await first.getByRole('button', { name: 'Save full board conditionally' }).click(); await expect(first.getByText('Board saved', { exact: true })).toBeVisible();
    await second.getByRole('textbox', { name: 'Discussion comment', exact: true }).fill('Second local edits must survive conflict');
    await second.getByRole('button', { name: 'Save full board conditionally' }).click();
    await expect(second.getByRole('textbox', { name: 'Discussion comment', exact: true })).toHaveValue('Second local edits must survive conflict');
    await expect(second.getByText(/Board changed remotely|Remote conflict|Inspect remote state/).first()).toBeVisible();

    // Rejection must preserve the full local scene and composer, not merely block saves.
    for (const [key, object] of objects) {
      if (key.endsWith('/head.json')) continue;

      const incoming = JSON.parse(new TextDecoder().decode(object.bytes));

      incoming.payload.failed = { ...incoming.payload.draft, destination: { kind: 'existing', storage: 'foreign-logical-storage', sessionId: 'foreign-session' } };
      const scene = JSON.parse(incoming.payload.scene);

        scene.camera.scrollX = 9876;
      incoming.payload.scene = JSON.stringify(scene); object.bytes = new TextEncoder().encode(JSON.stringify(incoming));
    }

    const preserved = await second.evaluate(() => localStorage.getItem('alohak.excalidraw-pilot.v1'));

    await second.getByRole('button', { name: 'Reload remote board (retain local recovery)' }).click();
    await expect(second.getByText(/Select the original authorized chat storage first/).first()).toBeVisible();
    await expect(second.getByRole('textbox', { name: 'Discussion comment', exact: true })).toHaveValue('Second local edits must survive conflict');
    expect(await second.evaluate(() => localStorage.getItem('alohak.excalidraw-pilot.v1'))).toBe(preserved);
    expect(remote.requests).toHaveLength(0); expect(remote.checkpoints()).toHaveLength(0);

    if (evidence) { await first.screenshot({ path: resolve(evidence, 'wide-board-native-panel.png') }); await second.screenshot({ path: resolve(evidence, 'phone-board-conflict-drawer.png') }); }

    await second.getByRole('button', { name: 'Close discussion', exact: true }).click(); await expect(second.getByRole('button', { name: 'Hide controls', exact: true })).toBeFocused();
  } finally { for (const fixture of fixtures) fixture.dispose(); await a.close(); await b.close(); }
  });
}
