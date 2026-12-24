import { test, expect } from '@playwright/test';
import { staticPreview } from '../ui/scripts/static-preview.mts';
import { nativeFixture, remoteFixture } from './pi-web/native-fixture';
import { resolve } from 'node:path';

const server = staticPreview(resolve('ui/dist'), '');
let origin: string;

test.beforeAll(async () => { await new Promise<void>(done => server.listen(0, '127.0.0.1', done)); origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`; });
test.afterAll(async () => { await new Promise<void>(done => server.close(() => done())); });

for (const delayed of [true]) {
  test(`fresh storage first full-board Save captures seed without renderer edits or legacy Save${delayed ? ' after delayed initial bridge and profile selection' : ''}`, async ({ page }) => {
  const remote = remoteFixture(), original = remote.fetcher;
  const objects = new Map<string, Uint8Array>();

  remote.fetcher = async (input, init) => {
    const request = new Request(input, init), key = new URL(request.url).pathname;

    if (!key.includes('/discussion-boards/')) return original(request);

    if (request.method === 'PUT') {
      expect(request.headers.get('If-None-Match')).toBe('*');

      if (objects.has(key)) return new Response(null, { status: 412 });

      objects.set(key, new Uint8Array(await request.arrayBuffer()));

      return new Response(null, { headers: { ETag: '"fresh"' } });
    }

    const bytes = objects.get(key);

    return bytes ? new Response(request.method === 'HEAD' ? null : bytes.slice().buffer, { headers: { ETag: '"fresh"', 'Content-Length': String(bytes.length), 'Content-Type': 'application/json' } }) : new Response(null, { status: 404 });
  };

  const fixture = await nativeFixture(page, origin + '/', remote, undefined, { endpoint: 'https://fixture.r2.cloudflarestorage.com/', region: 'auto' }, { transport: 'http-stream-v1', imageInput: true }, true);

  try {
    // Isolate initialization from all incidental renderer output. Real initialData
    // still renders; no normalization, viewport delivery or onChange can announce
    // a scene on the host's behalf. Disable legacy flush too, so effect cleanup
    // cannot accidentally supply the missing host announcement via saveDraft.
    await page.addInitScript(delayed => {
      (window as any).__initialGate = delayed ? new Promise(resolve => { (window as any).__releaseInitial = resolve; }) : Promise.resolve();
    }, delayed);
    await page.route('**/board-dom-*.js', async route => {
      const response = await route.fetch(), raw = await response.text();
      const pattern = /onChange:\([\w$]+,[\w$]+,[\w$]+\)=>\{[\w$]+===[\w$]+\.current&&[\w$]+\([\w$]+,[\w$]+,[\w$]+\)\}/g;

      expect([...raw.matchAll(pattern)]).toHaveLength(1);
      const record = [...raw.matchAll(pattern)][0][0].match(/&&([\w$]+)\(/)![1];
      const recordPattern = new RegExp(`(${record.replaceAll('$', '\\$')}=\\(0,[\\w$]+\\.useCallback\\)\\(\\([\\w$]+,[\\w$]+,[\\w$]+\\)=>\\{)`);

      expect(raw.match(recordPattern)).not.toBeNull();
      const flushPattern = /(\(0,[\w$]+\.useCallback\)\(async\(\)=>\{)clearTimeout/;

      expect(raw.match(flushPattern)).not.toBeNull();
      const sceneCallback = raw.match(/onScene:([\w$]+)/)![1];
      const initialCallback = raw.match(/onInitialScene:([\w$]+)/)![1];
      const initialCall = new RegExp(`${initialCallback.replaceAll('$', '\\$')}\\([^;]*?\\)\\.catch`);
      const delivery = raw.match(initialCall)![0].slice(0, -6).replace(`${initialCallback}(`, `((...args)=>{window.__initialRaw=args.at(-1);return ${initialCallback}(...args)})(`);

      await route.fulfill({ response, body: raw.replace(new RegExp(`${sceneCallback.replaceAll('$', '\\$')}\\(([^;]*?)\\)\\.catch`, 'g'), `${sceneCallback}((window.__localAfterReset=$1)).catch`).replace(recordPattern, '$1window.__freshRecordCalls=(window.__freshRecordCalls||0)+1;return;').replace(flushPattern, '$1return;clearTimeout').replace(initialCall, `(window.__initialPending=true,((...args)=>{window.__heldInitial=args;return window.__initialGate.then(()=>${initialCallback}(...args)).then(ack=>{window.__initialAck=ack;return ack})})(${raw.match(initialCall)![0].slice(initialCallback.length+1,-7)})).catch`) });
    });
    await page.goto(fixture.url);
    await page.evaluate(({ inference, storage, workspace }) => localStorage.setItem('alohak:connections:v2', JSON.stringify({ inference, storage, workspace })), { inference: fixture.inference, storage: fixture.storage, workspace: { repository: fixture.previews.navigation.repository, workspace: fixture.previews.workspace } });
    await page.goto(origin + '/review-pilot/');
    await page.getByRole('button', { name: 'Show controls', exact: true }).click();
    await expect(page.locator('.excalidraw__canvas.interactive')).toBeVisible();
    await page.getByRole('button', { name: 'Open discussion', exact: true }).click();
    await page.getByRole('button', { name: 'Board profile: Board overwrite', exact: true }).click();

    if (delayed) {
      await page.waitForFunction(() => (window as any).__initialPending === true);
      await page.getByRole('button', { name: 'Close discussion', exact: true }).click();
      await page.getByRole('button', { name: 'Reset…', exact: true }).click();
      await page.getByRole('button', { name: 'Replace saved pilot', exact: true }).click();
      await page.evaluate(() => (window as any).__releaseInitial());
      await page.waitForFunction(() => (window as any).__initialAck === false);
      await page.getByRole('button', { name: 'Open discussion', exact: true }).click();
    }

    await page.getByRole('button', { name: 'Reload remote board (retain local recovery)' }).click();
    await expect(page.getByText('No remote board; explicit Save creates its first head', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Save full board conditionally' }).click();
    await expect(page.getByText('Board saved', { exact: true })).toBeVisible();
    expect(await page.evaluate(() => (window as any).__freshRecordCalls)).toBeGreaterThan(0);

    const documents = [...objects.entries()].filter(([key]) => !key.endsWith('head.json'));

    expect(documents).toHaveLength(1);
    const envelope = JSON.parse(new TextDecoder().decode(documents[0][1]));

    expect(JSON.parse(envelope.payload.scene).elements.length).toBeGreaterThan(0);
    expect(envelope.payload.scene).toBe(await page.evaluate(() => (window as any).__localAfterReset));
    expect(envelope.payload.draft.contexts).toEqual([]);
    expect(remote.requests).toHaveLength(0);
  } finally { fixture.dispose(); }
  });
}
