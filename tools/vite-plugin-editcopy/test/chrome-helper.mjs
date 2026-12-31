// Controlled unpacked MV3 test. Never accesses external pages or existing profiles.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { readFile, writeFile } from 'node:fs/promises';
import { chromium } from '@playwright/test';

const evidence = resolve(process.env.EDITCOPY_EVIDENCE);
const extension = resolve('tools/vite-plugin-editcopy/extension');
const executablePath = process.env.EXTENSION_CHROME;
let context;
const child = createServer((req, res) => { res.setHeader('Content-Type', 'text/html'); res.end('<!doctype html><title>Controlled helper child</title><h1 id="copy">Ordinary non-Vite page</h1>'); });
const parent = createServer((req, res) => {
  res.setHeader('Content-Type', 'text/html');
  res.end(`<!doctype html><title>Controlled helper parent</title><h1>Untouched parent</h1><iframe name="selected" src="http://127.0.0.1:${child.address().port}/" sandbox="allow-scripts allow-forms allow-same-origin allow-popups" style="width:850px;height:650px"></iframe><iframe name="sibling" src="http://127.0.0.1:${child.address().port}/" sandbox="allow-scripts allow-forms allow-same-origin allow-popups"></iframe>`);
});

try {
  await new Promise((done) => child.listen(0, '127.0.0.1', done));
  await new Promise((done) => parent.listen(0, '127.0.0.1', done));

  if (process.env.TEST_ONLY_PREGRANT === '1') {
    // Isolated test-profile fixture only, NOT a substitute for native user consent testing.
    const path = resolve(evidence, 'chrome-helper-profile/Default/Preferences');
    const preferences = JSON.parse(await readFile(path, 'utf8'));

    for (const item of Object.values(preferences.extensions.settings)) {
      if (item.path !== extension) continue;

      for (const key of ['active_permissions', 'granted_permissions']) item[key].explicit_host = ['http://127.0.0.1/*'];
    }

    await writeFile(path, JSON.stringify(preferences));
    console.log('TEST FIXTURE: local-only host permission preseeded in disposable profile; native consent UI is not covered.');
  }

  context = await chromium.launchPersistentContext(resolve(evidence, 'chrome-helper-profile'), {
    executablePath, headless: true,
    args: ['--no-sandbox', `--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
    viewport: { width: 1280, height: 900 }, recordVideo: { dir: resolve(evidence, 'helper-video') },
  });
  let worker = context.serviceWorkers()[0];

  if (!worker) worker = await context.waitForEvent('serviceworker', { timeout: 15000 });

  const id = new URL(worker.url()).host;
  const page = await context.newPage();

  await page.goto(`http://127.0.0.1:${parent.address().port}/`);
  await page.bringToFront();
  const [tab] = await worker.evaluate(() => chrome.tabs.query({ active: true, lastFocusedWindow: true }));
  // Native context menu dispatch is not automated; selection is unit-tested.
  // The initial controlled child frame is frame 1 in this fresh tab.
  const selectedUrl = `http://127.0.0.1:${child.address().port}/`;
  const permissionPage = await context.newPage();

  await permissionPage.goto(`chrome-extension://${id}/permission.html#${encodeURIComponent(JSON.stringify({ tabId: tab.id, frameId: 1, url: selectedUrl }))}`);
  const initialPermission = await worker.evaluate(() => chrome.permissions.contains({ origins: ['http://127.0.0.1/*'] }));

  if (!initialPermission) await permissionPage.locator('#activate').click();

  await permissionPage.waitForTimeout(1000);
  console.log('Native permission outcome:', await permissionPage.locator('#status').textContent());
  await permissionPage.screenshot({ path: resolve(evidence, '04-helper-permission.png') });
  const permissions = await worker.evaluate(() => chrome.permissions.getAll());

  console.log('Actual permissions:', JSON.stringify(permissions));

  if (!permissions.origins?.length) {
    console.log('GAP: headless Chrome did not grant native optional site permission. No frame injection attempted. Permission/selection logic covered by unit tests.');
  } else {
    // Once explicitly granted, enumerate only the controlled local tab's frame results.
    const results = await worker.evaluate(async ({ tabId }) => chrome.scripting.executeScript({ target: { tabId, allFrames: true }, func: () => ({ name: window.name, url: location.href }) }), { tabId: tab.id });
    const selected = results.find((result) => result.result.name === 'selected');

    assert.ok(selected);
    await permissionPage.goto(`chrome-extension://${id}/permission.html#${encodeURIComponent(JSON.stringify({ tabId: tab.id, frameId: selected.frameId, url: selectedUrl }))}`);
    await permissionPage.reload();
    // A granted hostname must still not auto-activate any frame.
    assert.equal(await page.frame({ name: 'selected' }).locator('.__ce-panel').count(), 0);
    assert.equal(await page.frame({ name: 'sibling' }).locator('.__ce-panel').count(), 0);
    assert.equal(await page.locator('.__ce-panel').count(), 0);
    await permissionPage.locator('#activate').click();
    await permissionPage.waitForTimeout(1500);
    console.log('Activation status:', await permissionPage.locator('#status').textContent());
    await permissionPage.getByText('Toggled editor in selected frame only.', { exact: false }).waitFor({ timeout: 5000 });
    await page.bringToFront();
    const frame = page.frame({ name: 'selected' });

    await frame.locator('#copy').click();
    await frame.locator('.__ce-popover-textarea').fill('Edited ordinary frame');
    await frame.locator('.__ce-btn-save').click();
    assert.equal(await frame.locator('#copy').textContent(), 'Edited ordinary frame');
    assert.equal(await page.locator('.__ce-panel').count(), 0);
    assert.equal(await page.frame({ name: 'sibling' }).locator('.__ce-panel').count(), 0);
    await page.screenshot({ path: resolve(evidence, '05-helper-selected-frame.png') });
    await frame.locator('.__ce-panel-toggle').click();
    await frame.locator('.__ce-btn-stop').click();
    assert.equal(await frame.locator('#copy').textContent(), 'Ordinary non-Vite page');
    assert.equal(await frame.locator('.__ce-panel, .__ce-popover, #__copy-editor-styles').count(), 0);
    await permissionPage.locator('#revoke').click();
    assert.equal(await worker.evaluate(() => chrome.permissions.contains({ origins: ['http://127.0.0.1/*'] })), false);
    console.log('PASS: real MV3 isolated-world selected-frame DOM editing, parent/sibling untouched, restoration and revoke');
  }
} finally {
  if (context) await context.close();

  await new Promise((done) => parent.close(done));
  await new Promise((done) => child.close(done));
}
