import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { staticPreview } from '../ui/scripts/static-preview.mts';

const server = staticPreview(resolve('ui/dist'), '');
let origin: string;

test.beforeAll(async () => { await new Promise<void>(done => server.listen(0, '127.0.0.1', done)); origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`; });
test.afterAll(async () => { await new Promise<void>(done => server.close(() => done())); });

const scene = () => {
  const value = JSON.parse(readFileSync(new URL('../ui/tests/real-pilot-scene.json', import.meta.url), 'utf8'));

  // Captured element indices/bindings are independently covered by the full
  // admission journey. This fixture isolates complete file dictionary loading.
  value.elements = [];

  return value;
};

test('authoritative SVG needing renderer normalization fails before mounting, without replacing source', async ({ page }) => {
  const value = scene(); const file = Object.values(value.files)[0] as any;

  file.dataURL = `data:image/svg+xml;base64,${Buffer.from('<svg><rect width="20" height="20" fill="red"/></svg>').toString('base64')}`;
  file.version = 7; file.lastRetrieved = 123;
  await page.addInitScript(value => localStorage.setItem('alohak.excalidraw-pilot.v1', JSON.stringify(value)), value);
  await page.goto(origin + '/review-pilot/');
  await page.getByRole('button', { name: 'Show controls', exact: true }).click();
  await expect(page.locator('.pilot-notice').filter({ hasText: 'Renderer cannot preserve exact authoritative SVG source' })).toBeVisible();
  await expect(page.locator('.excalidraw__canvas.interactive')).toHaveCount(0);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('alohak.excalidraw-pilot.v1')!))).toEqual(value);
});
test('real SVG insertion normalizes a new source; complete generated files and metadata survive remount', async ({ page }) => {
  const initial = scene();

  for (const file of Object.values(initial.files) as any[]) { file.version = 7; file.lastRetrieved = 123; }

  // First load: the validated complete scene itself is the authority.
  await page.addInitScript(value => { if (!localStorage.getItem('alohak.excalidraw-pilot.v1')) localStorage.setItem('alohak.excalidraw-pilot.v1', JSON.stringify(value)); }, initial);
  await page.goto(origin + '/review-pilot/');
  await page.getByRole('button', { name: 'Show controls', exact: true }).click();
  await page.getByRole('button', { name: 'Save draft', exact: true }).click();
  await expect.poll(async () => page.evaluate(() => JSON.parse(localStorage.getItem('alohak.excalidraw-pilot.v1')!))).toEqual(initial);
  await page.evaluate(() => {
    (window as any).showOpenFilePicker = async () => [{ getFile: async () => new File(['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20"><rect width="20" height="20" fill="red"/></svg>'], 'normalization.svg', { type: 'image/svg+xml' }) }];
  });
  await page.getByRole('radio', { name: 'Insert image', exact: true }).locator('..').click();
  await page.locator('.excalidraw__canvas.interactive').click({ position: { x: 700, y: 500 } });
  await expect.poll(async () => page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('alohak.excalidraw-pilot.v1') || '{"files":{}}').files).length)).toBe(3);
  // Public API adds a NEW, non-authoritative file. Real addMissingFiles must
  // generate version=2 when it supplies missing SVG dimensions/viewBox.
  await page.evaluate(() => {
    const node = document.querySelector('.excalidraw__canvas.interactive')!;
    let fiber = (node as any)[Object.keys(node).find(key => key.startsWith('__reactFiber'))!];
    let api: any;

    while (fiber && !api) {
      for (let hook = fiber.memoizedState; hook && typeof hook === 'object'; hook = hook.next) if (hook.memoizedState?.getFiles && hook.memoizedState?.addFiles) api = hook.memoizedState;
      fiber = fiber.return;
    }

    if (!api) throw Error('Real public editor API not found');

    const dataURL = `data:image/svg+xml;base64,${btoa('<svg xmlns="http://www.w3.org/2000/svg"><rect width="20" height="20"/></svg>')}`;

    api.addFiles([
      { id: 'renderer-generated', mimeType: 'image/svg+xml', created: 123, lastRetrieved: 456, dataURL },
      { id: 'renderer-incremented', mimeType: 'image/svg+xml', created: 123, version: 7, dataURL },
    ]);
  });
  await expect.poll(async () => page.evaluate(() => JSON.parse(localStorage.getItem('alohak.excalidraw-pilot.v1')!).files['renderer-generated']?.version)).toBe(2);
  await page.getByRole('button', { name: 'Save draft', exact: true }).click();
  const generated = await page.evaluate(() => JSON.parse(localStorage.getItem('alohak.excalidraw-pilot.v1')!));

  expect(generated.files['renderer-generated'].version).toBe(2);
  expect(generated.files['renderer-incremented'].version).toBe(8);
  const file = Object.values(generated.files).find((file: any) => file.created > 123) as any;

  expect(file.mimeType).toBe('image/svg+xml'); expect(file.lastRetrieved).toEqual(expect.any(Number));
  expect(Buffer.from(file.dataURL.split(',')[1], 'base64').toString()).toContain('width="20" height="20"');
  await page.reload();
  await page.getByRole('button', { name: 'Show controls', exact: true }).click();
  await page.getByRole('button', { name: 'Save draft', exact: true }).click();
  await expect.poll(async () => page.evaluate(() => JSON.parse(localStorage.getItem('alohak.excalidraw-pilot.v1')!))).toEqual(generated);
});
