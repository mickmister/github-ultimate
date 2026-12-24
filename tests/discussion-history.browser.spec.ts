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
test('production board selection → explicit host draft → actual SDK/broker original and crop pixels', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, ...(evidence ? { recordVideo: { dir: evidence, size: { width: 1440, height: 1000 } } } : {}) });
  const page = await context.newPage();
  const remote = remoteFixture();
  const images = new Map<string, { bytes: Uint8Array; etag: string; type: string }>();
  const requests: any[] = [];
  const fetcher = remote.fetcher;

  remote.fetcher = async (input, init) => {
    const request = new Request(input, init), url = new URL(request.url);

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

    await page.getByRole('button', { name: 'Send discussion', exact: true }).click();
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

    expect(original.width).toBe(4); expect(original.height).toBe(4);
    expect(crop).toEqual({ width: 2, height: 2, pixels: [255,0,0,255,255,0,0,255,255,0,0,255,255,0,0,255] });
    // Obtain the real React-held editor API and controller, not replacement services.
    await page.evaluate(() => {
      const element = document.querySelector('.excalidraw__canvas.interactive')!;
      let fiber = (element as any)[Object.keys(element).find(key => key.startsWith('__reactFiber'))!];
      let api: any, controller: any;

      while (fiber) {
        for (let hook = fiber.memoizedState; hook && typeof hook === 'object'; hook = hook.next) {
          const value = hook.memoizedState;

          if (value?.getFiles && value?.addFiles) api = value;

          if (value?.entries instanceof Map && value?.submitDiscussion) controller = value;
        }

        if (fiber.memoizedProps?.value?.entries instanceof Map) controller = fiber.memoizedProps.value;

        fiber = fiber.return;
      }

      if (!api || !controller) throw Error('Production API/controller not found');

      (window as any).astra = { api, controller };
    });
    await page.evaluate(async () => {
      const {controller} = (window as any).astra;

      await [...controller.entries.values()][0].handle.send('Follow up without re-admission');
    });
    expect(requests).toHaveLength(6);
    expect(imageURLs(requests[5])).toHaveLength(4);
    // Re-admit the exact same still-live selection with a new crop identity.
    await page.getByRole('button', {name: 'Destination: Inspect the controlled red crop and original', exact:true}).click();
    await page.getByRole('button', {name:'Add selection to discussion',exact:true}).click();
    await comment.fill('Continue the same exact still-authorized image');
    await page.getByRole('button', {name:'Send discussion',exact:true}).click();
    await expect(comment).toHaveValue('');
    expect(requests).toHaveLength(9);
    const latest = requests[8];

    if (evidence) { await page.screenshot({path:resolve(evidence,'history-re-admission.png')}); await writeFile(resolve(evidence,'history-request.json'), JSON.stringify(latest,null,2)); }

    expect(JSON.stringify(latest)).not.toContain('Image not admitted under current authority');
    expect(imageURLs(latest)).toHaveLength(6);
  } finally { fixture.dispose(); await context.close(); }
});
