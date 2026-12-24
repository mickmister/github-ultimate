import { test, expect } from '@playwright/test';
import { staticPreview } from '../ui/scripts/static-preview.mts';
import { nativeFixture, remoteFixture } from './pi-web/native-fixture';
import { resolve } from 'node:path';

const server = staticPreview(resolve('ui/dist'), '');
let origin: string;

test.beforeAll(async () => { await new Promise<void>(done => server.listen(0, '127.0.0.1', done)); origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`; });
test.afterAll(async () => { await new Promise<void>(done => server.close(() => done())); });

for (const rejection of ['logical identity', 'cancelled permission'] as const) {
  const delayed = true;

  test(`rejected ${rejection} recovery preserves unchanged initialization for first Save`,  async ({ page }) => {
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
      (window as any).__permissionGate = new Promise(resolve => { (window as any).__releasePermission = resolve; });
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
      const initialCallback = raw.match(/onInitialScene:([\w$]+)/)![1];
      const initialCall = new RegExp(`${initialCallback.replaceAll('$', '\\$')}\\([^;]*?\\)\\.catch`);
      const args = raw.match(initialCall)![0].slice(initialCallback.length + 1, -7);
      const delivery = `((...args)=>{window.__initialRaw=args.at(-1);window.__initialPending=true;return window.__initialGate.then(()=>${initialCallback}(...args)).then(ack=>{window.__initialAck=ack;return ack})})(${args})`;
      const permission = /await ([\w$]+\([\w$]+\.id\))\|\|/g;

      expect([...raw.matchAll(permission)]).toHaveLength(1);
      const instrumented = rejection === 'cancelled permission' ? raw.replace(permission, 'await (window.__permissionPending=true,window.__permissionGate.then(()=>$1))||') : raw;

      await route.fulfill({ response, body: instrumented.replace(recordPattern, '$1window.__freshRecordCalls=(window.__freshRecordCalls||0)+1;return;').replace(flushPattern, '$1return;clearTimeout').replace(initialCall, `${delivery}.catch`) });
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
      await page.evaluate(() => (window as any).__releaseInitial());
    }

    await page.getByRole('button', { name: 'Reload remote board (retain local recovery)' }).click();
    await expect(page.getByText('No remote board; explicit Save creates its first head', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Save full board conditionally' }).click();
    await expect(page.getByText('Board saved', { exact: true })).toBeVisible();
    expect(await page.evaluate(() => (window as any).__freshRecordCalls)).toBeGreaterThan(0);
    expect(await page.evaluate(() => localStorage.getItem('alohak.excalidraw-pilot.v1'))).toBeNull();
    const documents = [...objects.entries()].filter(([key]) => !key.endsWith('head.json'));

    expect(documents).toHaveLength(1);
    const envelope = JSON.parse(new TextDecoder().decode(documents[0][1]));

    expect(JSON.parse(envelope.payload.scene).elements.length).toBeGreaterThan(0);
    expect(envelope.payload.scene).toBe(await page.evaluate(() => (window as any).__initialRaw));
    expect(envelope.payload.draft.contexts).toEqual([]);
    const retained = {...envelope.payload, chatStorage: rejection === 'logical identity' ? 'foreign-logical-storage' : envelope.payload.chatStorage};

    await page.evaluate(value => {
      const id = localStorage.getItem('alohak.board-identity.v1');

      localStorage.setItem(`alohak.board-document.v2:${id}`, JSON.stringify(value));
    }, retained);
    objects.clear();
    await page.reload();
    await page.getByRole('button', {name:'Show controls',exact:true}).click();
    await expect(page.locator('.excalidraw__canvas.interactive')).toBeVisible();
    await page.getByRole('button', {name:'Open discussion',exact:true}).click();
    await page.waitForFunction(()=> (window as any).__initialPending);

    if (rejection === 'logical identity') {
      await expect(page.getByText(/Local recovery retained, not overwritten:.*matching logical/)).toBeVisible();
      await page.getByRole('button', {name:'Board profile: Board overwrite',exact:true}).click();
      await page.evaluate(()=> (window as any).__releaseInitial());
    } else {
      await page.waitForFunction(()=> (window as any).__permissionPending);
      await page.evaluate(()=> (window as any).__releaseInitial());
      // The real host must retain this callback while preparation is pending.
      await page.waitForTimeout(100);
      expect(await page.evaluate(()=> (window as any).__initialAck)).toBeUndefined();
      await page.getByRole('button', {name:'Board profile: Board overwrite',exact:true}).click();
      await expect(page.getByText(/Local recovery retained, not overwritten:/)).toBeVisible();
      await page.evaluate(()=> (window as any).__releasePermission());
      await expect(page.locator('.pilot-canvas')).not.toHaveAttribute('inert', '');
    }

    await page.waitForFunction(() => (window as any).__initialAck === true);
    await page.getByRole('button', {name:'Reload remote board (retain local recovery)'}).click();
    await expect(page.getByText('No remote board; explicit Save creates its first head', {exact:true})).toBeVisible();
    await page.getByRole('button', {name:'Save full board conditionally'}).click();
    await expect(page.getByText('Board saved', {exact:true})).toBeVisible();
    const saved = [...objects.entries()].filter(([key]) => !key.endsWith('head.json'));

    expect(saved).toHaveLength(1);
    const reloadedInitial = await page.evaluate(() => (window as any).__initialRaw);

    expect(JSON.parse(new TextDecoder().decode(saved[0][1])).payload.scene).toBe(reloadedInitial);
    expect(JSON.parse(reloadedInitial).files).toEqual(JSON.parse(envelope.payload.scene).files);
    expect(await page.evaluate(() => localStorage.getItem('alohak.excalidraw-pilot.v1'))).toBeNull();
    expect(remote.requests).toHaveLength(0);
  } finally { fixture.dispose(); }
  });
}
