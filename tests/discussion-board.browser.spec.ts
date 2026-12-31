import { test, expect } from '@playwright/test';
import { staticPreview } from '../ui/scripts/static-preview.mts';
import { nativeFixture, remoteFixture } from './pi-web/native-fixture';
import { resolve } from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { chatStorageId } from '../hosted/pi-chat-core';

const evidence = process.env.DISCUSSION_CAPTURE_DIR;
const server = staticPreview(resolve('ui/dist'), '');
let origin: string;

test.beforeAll(async () => { await new Promise<void>(done => server.listen(0, '127.0.0.1', done)); origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

  if (evidence) await mkdir(evidence, { recursive: true }); });
test.afterAll(async () => { await new Promise<void>(done => server.close(() => done())); });
for (const gatedPreview of [false, true]) test(`production board selection → explicit host draft → actual SDK/broker original and crop pixels${gatedPreview ? ' · preview settles during Send press' : ''}`, async ({ browser }, testInfo) => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, ...(evidence ? { recordVideo: { dir: evidence, size: { width: 1440, height: 1000 } } } : {}) });
  const page = await context.newPage();
  const timeline: unknown[] = [];
  const stamp = (phase: string, detail?: unknown) => timeline.push({ ms: Date.now(), phase, detail });

  await page.exposeFunction('recordDiscussionDiagnostic', (value: unknown) => stamp('dom', value));
  await page.addInitScript(() => {
    const record = (window as any).recordDiscussionDiagnostic;

    for (const type of ['pointerdown', 'pointerup', 'click', 'input', 'change', 'focusin', 'focusout']) document.addEventListener(type, event => {
      const element = event.target as HTMLElement;

      if (!type.startsWith('pointer') && type !== 'click' && !element.closest('[role="button"], textarea, input')) return;

      const send = [...document.querySelectorAll('[role="button"]')].find(node => node.textContent === 'Send discussion');

      void record({ type, label: element.getAttribute('aria-label'), text: element.textContent?.slice(0, 120), value: (element as HTMLInputElement).value, x: (event as MouseEvent).clientX, y: (event as MouseEvent).clientY, send: send?.getBoundingClientRect().toJSON(), scrollY: window.scrollY });
    }, true);
  });
  const remote = remoteFixture();
  let releasePreview!: () => void;
  const previewGate = new Promise<void>(resolve => { releasePreview = resolve; });
  let imageReads = 0;
  const images = new Map<string, { bytes: Uint8Array; etag: string; type: string }>();
  const requests: any[] = [];
  const fetcher = remote.fetcher;

  remote.fetcher = async (input, init) => {
    const request = new Request(input, init), url = new URL(request.url);

    stamp('request', { method: request.method, host: url.hostname, path: url.pathname });

    if (url.hostname === 'inference.example') {
      expect(request.headers.get('Authorization')).toBe('Bearer private-fixture-secret');
      const body = await request.json();

      requests.push(body);
      const step = (requests.length - 1) % 3;

      expect(body.tools.map((tool: any) => tool.function.name)).toEqual(['discussion_context', 'discussion_image']);
      const delta = step < 2 ? { tool_calls: [{ index: 0, id: `image-${requests.length}`, type: 'function', function: { name: 'discussion_image', arguments: JSON.stringify({ index: '0', variant: step === 0 ? 'original' : 'crop' }) } }] } : { content: 'Controlled original and crop received' };

      return new Response(`data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: null }] })}\n\ndata: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: step < 2 ? 'tool_calls' : 'stop' }] })}\n\ndata: [DONE]\n\n`, { headers: { 'content-type': 'text/event-stream' } });
    }

    if (url.pathname.includes('/discussion-boards/')) {
      expect(request.headers.get('Authorization')).toMatch(/^AWS4-HMAC-SHA256 /);
      const key = decodeURIComponent(url.pathname);

      if (request.method === 'PUT') {
        expect(request.headers.get('If-None-Match')).toBe('*');

        if (images.has(key)) return new Response('', { status: 412 });

        const bytes = new Uint8Array(await request.arrayBuffer()), etag = `"${createHash('sha256').update(bytes).digest('hex')}"`;

        images.set(key, { bytes, etag, type: request.headers.get('Content-Type')! });

        return new Response('', { headers: { ETag: etag } });
      }

      // First GET is immutable upload readback; subsequent GETs are the real
      // asynchronous preview pipeline. Hold only until the physical press starts.
      if (gatedPreview && ++imageReads > 1) await previewGate;

      const image = images.get(key);

      if (!image) return new Response('', { status: 404 });

      return new Response(new Uint8Array(image.bytes).buffer, { headers: { ETag: image.etag, 'Content-Type': image.type, 'Content-Length': String(image.bytes.length) } });
    }

    return fetcher(request);
  };

  const fixture = await nativeFixture(page, origin + '/', remote, undefined, { endpoint: 'https://fixture.r2.cloudflarestorage.com/', region: 'auto' }, { transport: 'http-stream-v1', imageInput: true });
  const errors: string[] = [];

  page.on('pageerror', error => errors.push(String(error)));

  try {
    await page.goto(fixture.url);
    // Seed only authorized connection selection. The controller still discovers
    // the real runtime and credentials through the production broker.
    await page.evaluate(({ inference, storage, workspace }) => localStorage.setItem('alohak:connections:v2', JSON.stringify({ inference, storage, workspace })), { inference: fixture.inference, storage: fixture.storage, workspace: { repository: fixture.previews.navigation.repository, workspace: fixture.previews.workspace } });
    const url = new URL(fixture.url);

    url.pathname = '/review-pilot/'; await page.goto(url.href);
    await expect(page.getByTestId('review-pilot')).toBeVisible();
    await page.getByRole('button', { name: 'Show controls', exact: true }).click();
    await page.getByRole('button', { name: 'Save draft', exact: true }).click();
    await expect(page.getByText('Saved on this device', { exact: true })).toBeVisible();
    // Controlled local source: deterministic 4×4 quadrants. Production scene
    // parser/editor receives PNG and a real image-aligned rectangle, not a mock
    // composer or pixel algorithm.
    await page.evaluate(storageId => {
      const key = 'alohak.excalidraw-pilot.v1', draft = JSON.parse(localStorage.getItem(key)!);
      const canvas = document.createElement('canvas');

      canvas.width = 4; canvas.height = 4;
      const ctx = canvas.getContext('2d')!;

      for (const [color, x, y] of [['#ff0000',0,0],['#00ff00',2,0],['#0000ff',0,2],['#ffff00',2,2]] as const) { ctx.fillStyle = color; ctx.fillRect(x,y,2,2); }

      const image = draft.elements.find((element: any) => element.type === 'image');

      image.x = 100; image.y = 100; image.width = 400; image.height = 400;
      draft.elements = [image, { ...draft.elements.find((element: any) => element.type === 'embeddable'), id: 'controlled-region', type: 'rectangle', link: null, x: 100, y: 100, width: 200, height: 200 }];
      draft.files[image.fileId] = { ...draft.files[image.fileId], mimeType: 'image/png', dataURL: canvas.toDataURL('image/png') };
      draft.camera = { scrollX: 30, scrollY: 30, zoom: 1 };
      const raw = JSON.stringify(draft);

      localStorage.setItem(key, raw);
      // Full-board recovery is authoritative on reload. Seed a coherent complete
      // document instead of asking the legacy scene to override that recovery.
      const boardId = localStorage.getItem('alohak.board-identity.v1')!;
      const recoveryKey = `alohak.board-document.v2:${boardId}`;
      const recovery = { version: 2, scene: raw, chatStorage: storageId, sourceStorage: storageId, sources: [], draft: { text: '', contexts: [], destination: { kind: 'new', creationId: crypto.randomUUID() }, revision: 0 }, creations: [], links: [] };

      localStorage.setItem(recoveryKey, JSON.stringify(recovery));
    }, chatStorageId(fixture.storage));
    await page.reload(); await expect(page.getByTestId('review-pilot')).toBeVisible();
    await page.getByRole('button', { name: 'Show controls', exact: true }).click();
    await expect(page.locator('.excalidraw__canvas.interactive')).toBeVisible();
    await page.getByRole('button', { name: 'Fit board', exact: true }).click();
    const canvas = page.locator('.excalidraw__canvas.interactive');

    await canvas.click({ position: { x: 10, y: 10 } }); await page.keyboard.press('Control+a');
    await page.getByRole('button', { name: 'Add selection to discussion', exact: true }).click();
    await expect(page.getByText('Discussion · 1 ordered contexts · unsent until Send', { exact: true })).toBeVisible();
    expect(requests).toHaveLength(0);
    const comment = page.getByRole('textbox', { name: 'Discussion comment', exact: true });

    await comment.fill('Inspect the controlled red crop and original');

    if (evidence) await page.screenshot({ path: resolve(evidence, 'production-board-explicit-draft.png') });

    const send = page.getByRole('button', { name: 'Send discussion', exact: true });

    if (gatedPreview) {
      const before = (await send.boundingBox())!;

      await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2);
      await page.mouse.down();
      releasePreview();
      await expect(page.getByRole('img', { name: 'Exact selected crop', exact: true })).toBeVisible();
      const after = (await send.boundingBox())!;

      // Preview availability must not move the action under an in-flight press.
      expect(after).toEqual(before);
      await page.mouse.up();
    } else await send.click();

    await expect(comment).toHaveValue('');
    expect(requests).toHaveLength(3);
    const decode = async (dataURL: string) => page.evaluate(async data => { const image = await createImageBitmap(await (await fetch(data)).blob()); const canvas = document.createElement('canvas');

      canvas.width = image.width; canvas.height = image.height; const ctx = canvas.getContext('2d')!;

      ctx.drawImage(image,0,0); const pixels = [...ctx.getImageData(0,0,image.width,image.height).data];

      return { width: image.width, height: image.height, pixels }; }, dataURL);
    const imageURLs = (body: any) => body.messages.flatMap((message: any) => Array.isArray(message.content) ? message.content.filter((block: any) => block.type === 'image_url').map((block: any) => block.image_url.url) : []);
    const originals = imageURLs(requests[1]), both = imageURLs(requests[2]);

    expect(originals).toHaveLength(1); expect(both).toHaveLength(2);
    const original = await decode(originals[0]), crop = await decode(both[1]);
    const nativeCrop = page.getByRole('img', { name: 'Exact selected crop', exact: true });

    await expect(nativeCrop).toBeVisible();
    const previewPixels = await decode((await nativeCrop.getAttribute('src'))!);

    expect(previewPixels).toEqual(crop);
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(nativeCrop).toBeVisible();
    const cropBox = await nativeCrop.boundingBox(), commentBox = await comment.boundingBox();

    expect(cropBox!.y + cropBox!.height).toBeLessThanOrEqual(commentBox!.y);
    await comment.fill('Narrow composition keeps the exact crop visible');

    if (evidence) await page.screenshot({ path: resolve(evidence, 'phone-exact-crop-composition.png') });

    await comment.fill('');
    await page.setViewportSize({ width: 1440, height: 1000 });
    expect(original.width).toBe(4); expect(original.height).toBe(4);
    expect(crop).toEqual({ width: 2, height: 2, pixels: [255,0,0,255,255,0,0,255,255,0,0,255,255,0,0,255] });
    // A second selected image enters the SAME ordered draft and explicit existing
    // destination. Selection never triggers a request.
    await page.getByRole('button', { name: 'Destination: Inspect the controlled red crop and original', exact: true }).click();
    await page.getByRole('button', { name: 'Add selection to discussion', exact: true }).click();
    await expect(page.getByText('Discussion · 1 ordered contexts · unsent until Send', { exact: true })).toBeVisible();
    expect(requests).toHaveLength(3);
    await page.getByRole('button', { name: 'Add selection to discussion', exact: true }).click();
    await expect(page.getByText('Discussion · 2 ordered contexts · unsent until Send', { exact: true })).toBeVisible();
    expect(requests).toHaveLength(3);
    // Remove the exact board source with the real editor, revoking old context.
    await canvas.click({ position: { x: 10, y: 10 } }); await page.keyboard.press('Control+a'); await page.keyboard.press('Delete');
    await comment.fill('The original was deleted; do not replace it');
    await page.getByRole('button', { name: 'Send discussion', exact: true }).click();
    await expect(comment).toHaveValue('');
    expect(requests).toHaveLength(6);
    expect(JSON.stringify(requests.slice(3))).not.toContain('data:image/png;base64,');
    expect(JSON.stringify(requests[5])).toContain('unavailable');
    const checkpoints = remote.checkpoints();

    expect(checkpoints.length).toBeGreaterThan(0);
    expect(JSON.stringify(checkpoints)).not.toContain('data:image/png');
    expect(errors).toEqual([]);

    if (evidence) { await page.screenshot({ path: resolve(evidence, 'production-board-revoked-source.png') }); await writeFile(resolve(evidence, 'production-board-results.json'), JSON.stringify({ source: 'fcc2a084 + uncommitted recovery source', localControlled: true, requestCount: requests.length, immutableOriginals: images.size, original, crop, errors }, null, 2)); }
  } catch (failure) {
    {
      await writeFile(testInfo.outputPath('discussion-timeline.json'), JSON.stringify(timeline, null, 2));
      await writeFile(testInfo.outputPath('discussion-ui.txt'), await page.locator('body').innerText());
      await page.screenshot({ path: testInfo.outputPath('discussion-failure.png'), fullPage: true });
    }

    throw failure;
  } finally { releasePreview(); fixture.dispose(); await context.close(); }
});
