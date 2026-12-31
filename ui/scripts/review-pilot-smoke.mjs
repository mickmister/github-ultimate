import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { readFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { staticPreview } from './static-preview.mts';
import { controlledRuntime } from './controlled-runtime.mjs';

const root = resolve(process.env.UI_EXPORT_DIR || 'dist');
const { basePath: prefix } = JSON.parse(await readFile(resolve(root, 'build.json'), 'utf8'));
const server = staticPreview(root, prefix);

await new Promise(r => server.listen(0, '127.0.0.1', r));
const browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}) });
const key = 'alohak.excalidraw-pilot.v1';
const evidence = process.env.PILOT_CAPTURE_DIR;

if (evidence) await mkdir(evidence, { recursive: true });

try {
  for (const viewport of [{ width: 1440, height: 1000 }, { width: 390, height: 844 }]) {
    const context = await browser.newContext({ viewport, ...(evidence ? { recordVideo: { dir: evidence, size: viewport } } : {}) });

    await context.route('**/extension-runtime.js', r => r.fulfill({ contentType: 'text/javascript', body: controlledRuntime }));
    const page = await context.newPage(); const errors = [];

    page.on('pageerror', e => errors.push(e.stack || e.message));
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text());  });
    page.on('requestfailed', r => errors.push(`Failed ${r.url()} ${r.failure()?.errorText}`));
    page.on('response', r => { if (r.status() >= 400) errors.push(`HTTP ${r.status()} ${r.url()}`); });
    const url = `http://127.0.0.1:${server.address().port}${prefix}/review-pilot/`;
    const button = name => page.getByRole('button', { name, exact: true });
    const stored = () => page.evaluate(k => JSON.parse(localStorage.getItem(k)), key);

    await page.goto(url, { waitUntil: 'networkidle' });
    // Exercise both real rendered textareas: long prose must soft-wrap while
    // preserving explicit newlines and exact editable values through persistence.
    const prose = 'The screenshot needs a visible annotation before approval. Please keep this explanation readable across more than one line.\nKeep this explicit newline and all of this second paragraph exactly as entered.';

    const wrapping = async (control, value) => {
      assert.equal(await control.inputValue(), value);
      const bounds = await control.evaluate(el => ({ width: el.clientWidth, overflow: el.scrollWidth - el.clientWidth }));

      assert.ok(bounds.width > 0, 'Actual textarea is laid out');
      assert.ok(bounds.overflow <= 1, `No rendered horizontal text overflow: ${JSON.stringify(bounds)}`);
    };

    for (const [card, label] of [['Document', 'Document comment'], ['Question', 'Reason']]) {
      await button(card).click(); await page.waitForTimeout(1000);
      const control = page.getByRole('textbox', { name: new RegExp(`^${label}`) });

      await control.fill(prose); await wrapping(control, prose);
      // Public keyboard editing must not collapse newlines or disable entry.
      await control.press('End'); await control.press('!');
      const edited = await control.inputValue();

      assert.ok(edited.includes('\n')); assert.equal(edited.length, prose.length + 1);
      await button('Save draft').click();
      await page.getByRole('status').filter({ hasText: 'Saved on this device' }).waitFor();
      await page.reload({ waitUntil: 'networkidle' });
      await button(card).click(); await page.waitForTimeout(1000);
      await wrapping(page.getByRole('textbox', { name: new RegExp(`^${label}`) }), edited);
      console.log(`Rendered long-prose/newline wrap and exact save/reload passed: ${card} ${viewport.width}`);
    }

    await button('Document').click();
    await page.waitForTimeout(1000);

    if (evidence) await page.screenshot({ path: `${evidence}/startup-${viewport.width}.png` });

    await page.getByRole('textbox', { name: /^Document comment/ }).fill(`Controlled comment ${viewport.width}`);
    const paragraph = page.locator('[data-paragraph="0"]');

    await paragraph.scrollIntoViewIfNeeded();
    // Actual mouse text selection, not an editor or semantic-state injection.
    const words = await paragraph.evaluate(el => {
      const node = el.querySelector('span').firstChild;
      const range = document.createRange();

      range.setStart(node, 0); range.setEnd(node, 21);
      const rects = [...range.getClientRects()];

      return rects.map(r => ({ x: r.x, y: r.y, width: r.width, height: r.height }));
    });

    await page.mouse.move(words[0].x + 1, words[0].y + words[0].height / 2);
    const last = words.at(-1);

    await page.mouse.down(); await page.mouse.move(last.x + last.width - 1, last.y + last.height / 2, { steps: 20 }); await page.mouse.up();

    // Double-click word selection is also an ordinary supported browser gesture.
    if (!(await page.evaluate(() => window.getSelection()?.toString()))) await page.mouse.dblclick(words[0].x + 20, words[0].y + words[0].height / 2);

    await button('Highlight selection').click();
    assert.ok(await paragraph.locator('mark').count(), 'Persistent selected text highlight');
    await button('Save draft').click();
    await page.waitForFunction(k => JSON.parse(localStorage.getItem(k))?.notes.highlights.length > 0, key);

    if (evidence) await page.screenshot({ path: `${evidence}/controlled-document-${viewport.width}.png` });

    await button('Question').click(); await page.getByLabel('Needs changes', { exact: true }).check();
    await page.getByRole('textbox', { name: /^Reason/ }).fill('Controlled reason retained');
    await page.getByRole('navigation', { name: 'Question screenshots' }).getByRole('link', { name: /View screenshot B/ }).click();
    await button('Save draft').click();
    await page.waitForFunction(k => JSON.parse(localStorage.getItem(k))?.notes.reason === 'Controlled reason retained', key);
    await page.reload({ waitUntil: 'networkidle' });
    await button('Question').click();
    await page.waitForTimeout(1000);
    assert.equal(await page.getByLabel('Needs changes', { exact: true }).isChecked(), true);
    assert.equal(await page.getByRole('textbox', { name: /^Reason/ }).inputValue(), 'Controlled reason retained');
    await button('Document').click();
    assert.equal(await page.getByRole('textbox', { name: /^Document comment/ }).inputValue(), `Controlled comment ${viewport.width}`);
    assert.ok(await paragraph.locator('mark').count());
    await page.getByRole('navigation', { name: 'Document screenshots' }).getByRole('link', { name: /View screenshot A/ }).click();
    await button('Pen').click();
    await page.waitForTimeout(500);
    const canvas = await page.locator('.excalidraw__canvas.interactive').boundingBox();

    assert.ok(canvas);
    const x = canvas.x + canvas.width / 2, y = canvas.y + canvas.height / 2;

    await page.mouse.move(x - 30, y); await page.mouse.down(); await page.mouse.move(x + 30, y + 20, { steps: 20 }); await page.mouse.up();
    await button('Arrange / attach ink').click(); await button('Save draft').click();
    await page.waitForFunction(k => JSON.parse(localStorage.getItem(k))?.elements.some(e => e.type === 'freedraw'), key);
    const value = await stored();

    assert.ok(value.elements.filter(e => e.type === 'image').length === 2);
    assert.ok(value.elements.find(e => e.type === 'freedraw').groupIds.length, 'Drawn ink attached to screenshot');

    if (evidence) await page.screenshot({ path: `${evidence}/controlled-ink-${viewport.width}.png` });

    // Erase uses the real tool and history, then restore the stroke for movement.
    await button('Erase').click();
    await page.mouse.move(x, y + 10); await page.mouse.down(); await page.mouse.move(x + 10, y + 15, { steps: 5 }); await page.mouse.up();
    await button('Save draft').click(); await page.waitForTimeout(700);
    assert.ok((await stored()).elements.find(e => e.type === 'freedraw').isDeleted, 'Actual eraser removes stroke');
    await page.locator('.excalidraw__canvas.interactive').click({ position: { x: 10, y: 10 } });
    await page.keyboard.press('Control+z'); await page.waitForTimeout(150);
    await button('Arrange / attach ink').click();
    // Move the real group with a pointer drag. Relationships, not file IDs or
    // original coordinates, must carry image and stroke together.
    const before = await stored();

    await page.mouse.move(x, y + 8); await page.mouse.down(); await page.mouse.move(x + 45, y + 40, { steps: 15 }); await page.mouse.up();
    await button('Save draft').click(); await page.waitForTimeout(700);
    const moved = await stored();
    const imageBefore = before.elements.find(e => e.id === 'pilot-chat-image');
    const imageAfter = moved.elements.find(e => e.id === imageBefore.id);
    const strokeBefore = before.elements.find(e => e.type === 'freedraw');
    const strokeAfter = moved.elements.find(e => e.id === strokeBefore.id);

    assert.ok(imageBefore.x !== imageAfter.x || imageBefore.y !== imageAfter.y, 'Group actually moved');
    assert.equal(Math.round(imageAfter.x - imageBefore.x), Math.round(strokeAfter.x - strokeBefore.x));
    assert.equal(Math.round(imageAfter.y - imageBefore.y), Math.round(strokeAfter.y - strokeBefore.y));

    // Desktop resize proof. Phone-sized resize handles need separate touch
    // qualification; drawing and movement above are exercised at both sizes.
    if (viewport.width > 600) {
    const camera = moved.camera;

    await page.mouse.click(x + 45, y + 40);
    const right = canvas.x + (imageAfter.x + imageAfter.width + camera.scrollX) * camera.zoom + 4;
    const bottom = canvas.y + (imageAfter.y + imageAfter.height + camera.scrollY) * camera.zoom + 4;

    await page.mouse.move(right, bottom); await page.mouse.down(); await page.mouse.move(right - 45, bottom - 26, { steps: 15 }); await page.mouse.up();
    await button('Save draft').click(); await page.waitForTimeout(700);
    const resized = await stored();
    const resizedImage = resized.elements.find(e => e.id === imageAfter.id), resizedStroke = resized.elements.find(e => e.id === strokeAfter.id);

    assert.ok(Math.abs(resizedImage.width - imageAfter.width) > 10, 'Real group resize');
    assert.ok(Math.abs(resizedStroke.width / strokeAfter.width - resizedImage.width / imageAfter.width) < 0.03, 'Ink scales with screenshot');
    // Keyboard undo/redo operate on the actual editor scene and restore geometry.
    await page.locator('.excalidraw__canvas.interactive').click({ position: { x: 10, y: 10 } });

    for (let i = 0; i < 3; i++) {
      await button('Undo').click(); await button('Save draft').click(); await page.waitForTimeout(700);

      if (Math.abs((await stored()).elements.find(e => e.id === imageAfter.id).width - imageAfter.width) < 1) break;
    }

    assert.ok(Math.abs((await stored()).elements.find(e => e.id === imageAfter.id).width - imageAfter.width) < 1, 'Undo resize');
    await button('Redo').click(); await button('Save draft').click(); await page.waitForTimeout(700);
    assert.ok(Math.abs((await stored()).elements.find(e => e.id === imageAfter.id).width - resizedImage.width) < 1, 'Redo resize');
    }

    if (viewport.width > 600) {
      // Also move/resize the other surviving instance through public pointer UI.
      await button('Screenshot B').click(); await page.waitForTimeout(1000);
      await button('Save draft').click(); await page.waitForTimeout(700);
      const b0 = (await stored()).elements.find(e => e.id === 'pilot-picker-image');
      const box = await page.locator('.excalidraw__canvas.interactive').boundingBox();
      const cam = (await stored()).camera;
      const bx = box.x + (b0.x + b0.width / 2 + cam.scrollX) * cam.zoom;
      const by = box.y + (b0.y + b0.height / 2 + cam.scrollY) * cam.zoom;

      await page.mouse.move(bx, by); await page.mouse.down(); await page.mouse.move(bx - 65, by + 35, { steps: 15 }); await page.mouse.up();
      await button('Save draft').click(); await page.waitForTimeout(700);
      const bm = await stored(), b1 = bm.elements.find(e => e.id === b0.id);

      assert.ok(Math.abs(b1.x - b0.x) > 30, 'B actually moved');
      const br = box.x + (b1.x + b1.width + bm.camera.scrollX) * bm.camera.zoom + 4;
      const bb = box.y + (b1.y + b1.height + bm.camera.scrollY) * bm.camera.zoom + 4;

      await page.mouse.move(br, bb); await page.mouse.down(); await page.mouse.move(br - 50, bb - 30, { steps: 15 }); await page.mouse.up();
      await button('Save draft').click(); await page.waitForTimeout(700);
      const survivors = await stored();

      assert.ok(Math.abs(survivors.elements.find(e => e.id === b0.id).width - b1.width) > 10, 'B actually resized');
      await page.reload({ waitUntil: 'networkidle' });

      // Four independent surviving-target links after reload; assert current
      // image geometry, not old coordinates/file IDs or a mocked editor camera.
      for (const card of ['Document', 'Question']) for (const [letter, id] of [['A', 'pilot-chat-image'], ['B', 'pilot-picker-image']]) {
        await button(card).click(); await page.waitForTimeout(900);
        await page.getByRole('navigation', { name: `${card} screenshots` }).getByRole('link', { name: new RegExp(`View screenshot ${letter}`) }).click();
        await page.waitForTimeout(1100); await button('Save draft').click(); await page.waitForTimeout(700);
        const focused = await stored(), target = focused.elements.find(e => e.id === id);
        const expected = survivors.elements.find(e => e.id === id);

        assert.deepEqual([target.x, target.y, target.width, target.height], [expected.x, expected.y, expected.width, expected.height], `${card}->${letter} retains moved/resized geometry`);
        const bounds = await page.locator('.excalidraw__canvas.interactive').boundingBox();
        const left = (target.x + focused.camera.scrollX) * focused.camera.zoom;
        const top = (target.y + focused.camera.scrollY) * focused.camera.zoom;
        const width = target.width * focused.camera.zoom, height = target.height * focused.camera.zoom;

        assert.ok(left >= -2 && top >= -2 && left + width <= bounds.width + 2 && top + height <= bounds.height + 2, `${card}->${letter} intended current image fully in viewport`);
        assert.ok(Math.abs(left + width / 2 - bounds.width / 2) < 80 && Math.abs(top + height / 2 - bounds.height / 2) < 80, `${card}->${letter} intended target centered`);
        console.log(`Surviving moved/resized focus after reload passed: ${card}->${letter}`, { left, top, width, height });
      }

      if (evidence) await page.screenshot({ path: `${evidence}/surviving-focus-matrix-1440.png` });

      await button('Screenshot A').click(); await page.waitForTimeout(1000);
      await button('Save draft').click(); await page.waitForTimeout(700);
      const final = await stored(), a = final.elements.find(e => e.id === 'pilot-chat-image');
      const bounds = await page.locator('.excalidraw__canvas.interactive').boundingBox();

      await page.mouse.click(bounds.x + (a.x + a.width / 2 + final.camera.scrollX) * final.camera.zoom, bounds.y + (a.y + a.height / 2 + final.camera.scrollY) * final.camera.zoom);
    } else await page.mouse.click(x + 45, y + 40);

    await page.keyboard.press('Delete'); await button('Save draft').click(); await page.waitForTimeout(700);
    assert.ok((await stored()).elements.find(e => e.id === imageBefore.id).isDeleted, 'Target actually deleted');
    await button('Document').click(); await page.getByRole('navigation', { name: 'Document screenshots' }).getByRole('link', { name: /View screenshot A/ }).click();
    await page.getByRole('status').filter({ hasText: 'That item was removed.' }).waitFor();
    await page.reload({ waitUntil: 'networkidle' }); await button('Question').click();
    await page.getByRole('navigation', { name: 'Question screenshots' }).getByRole('link', { name: /View screenshot A/ }).click();
    await page.getByRole('status').filter({ hasText: 'That item was removed.' }).waitFor();
    assert.deepEqual(errors, [], `Strict browser errors ${viewport.width}`);
    console.log(`Real editor semantic/highlight/draw/attach/reload journey passed ${viewport.width}; browser emulation, not device acceptance`);
    await context.close();
  }

  const realScene = JSON.parse(await readFile(new URL('../tests/real-pilot-scene.json', import.meta.url), 'utf8'));
  /** @type {[string, string, unknown][]} */
  const corruptions = [
    ['boundElements', 'embeddable', {}], ['frameId', 'embeddable', {}], ['groupIds', 'image', [{}]],
    ['points', 'freedraw', [[0, {}]]], ['crop', 'image', {}], ['scale', 'image', [1, {}]],
  ];

  for (const [field, type, bad] of corruptions) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });

    await context.route('**/extension-runtime.js', r => r.fulfill({ contentType: 'text/javascript', body: controlledRuntime }));
    const page = await context.newPage(), errors = [];

    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('requestfailed', r => errors.push(`Failed ${r.url()} ${r.failure()?.errorText}`));
    page.on('response', r => { if (r.status() >= 400) errors.push(`HTTP ${r.status()} ${r.url()}`); });
    await page.goto(`http://127.0.0.1:${server.address().port}${prefix}/review-pilot/`, { waitUntil: 'networkidle' });
    // Network idle alone does not establish lazy editor readiness. Wait for a
    // public toolbar control enabled by Excalidraw's mounted API before reload.
    await page.waitForFunction(() => {
      const control = [...document.querySelectorAll('button')].find(b => b.textContent === 'Document');

      return control && !control.disabled && document.querySelector('.excalidraw__canvas.interactive');
    });
    // Settle the initial scene's local draft too: pagehide flush must not
    // overwrite the corruption fixture with an unsaved seed on reload.
    await page.getByRole('button', { name: 'Save draft', exact: true }).click();
    await page.getByRole('status').filter({ hasText: 'Saved on this device' }).waitFor();
    const broken = structuredClone(realScene);

    broken.elements.find(e => e.type === type)[field] = bad;
    const raw = JSON.stringify(broken);

    await page.evaluate(({ key, raw }) => localStorage.setItem(key, raw), { key, raw });
    await page.reload({ waitUntil: 'networkidle' });
    await page.getByRole('heading', { name: 'Cannot restore the pilot' }).waitFor();
    await page.getByRole('button', { name: 'Retry restore', exact: true }).click();
    await page.getByRole('heading', { name: 'Cannot restore the pilot' }).waitFor();
    await page.waitForTimeout(900);
    assert.equal(await page.evaluate(k => localStorage.getItem(k), key), raw, `${field}: original bytes preserved through retry`);
    assert.equal(await page.locator('.excalidraw__canvas.interactive').count(), 0, 'Invalid scene never mounted');
    await page.getByRole('button', { name: 'Reset pilot…', exact: true }).click();
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    assert.equal(await page.evaluate(k => localStorage.getItem(k), key), raw, 'Cancel keeps original');
    await page.getByRole('button', { name: 'Reset pilot…', exact: true }).click();
    await page.getByRole('button', { name: 'Replace saved pilot', exact: true }).click();
    await page.getByRole('button', { name: 'Document', exact: true }).waitFor();
    await page.waitForFunction(k => { const d = JSON.parse(localStorage.getItem(k));

      return Array.isArray(d?.elements[0].boundElements) && d.elements[0].boundElements.length === 0 && d.elements[0].frameId === null && d.elements.length === 4; }, key);
    assert.deepEqual(errors, [], `Strict malformed-scene errors: ${field}`);
    console.log(`Structurally malformed real-scene recovery passed: ${field}`);
    await context.close();
  }

  for (const mode of ['read-blocked', 'malformed', 'write-blocked']) {
    const context = await browser.newContext();

    await context.route('**/extension-runtime.js', r => r.fulfill({ contentType: 'text/javascript', body: controlledRuntime }));
    await context.addInitScript(({ mode, key }) => {
      if (mode === 'malformed') localStorage.setItem(key, '{broken');

      const get = Storage.prototype.getItem.bind(localStorage), set = Storage.prototype.setItem.bind(localStorage);

      globalThis.pilotStorageBlocked = true;

      Storage.prototype.getItem = function(k) { if (mode === 'read-blocked' && k === key && globalThis.pilotStorageBlocked) throw Error('Controlled read blocked');

        return get(k); };

      Storage.prototype.setItem = function(k, v) { if (mode === 'write-blocked' && k === key && globalThis.pilotStorageBlocked) throw Error('Controlled write blocked');

        return set(k, v); };
    }, { mode, key });
    const page = await context.newPage();

    await page.goto(`http://127.0.0.1:${server.address().port}${prefix}/review-pilot/`, { waitUntil: 'networkidle' });

    if (mode !== 'write-blocked') {
      await page.getByRole('heading', { name: 'Cannot restore the pilot' }).waitFor();

      if (mode === 'malformed') assert.equal(await page.evaluate(k => localStorage.getItem(k), key), '{broken', 'Do not overwrite malformed storage');
      else { await page.evaluate(() => { globalThis.pilotStorageBlocked = false; }); await page.getByRole('button', { name: 'Retry restore', exact: true }).click(); await page.getByRole('button', { name: 'Document', exact: true }).waitFor(); }
    } else {
      await page.getByRole('button', { name: 'Document', exact: true }).click();
      await page.getByLabel('Document comment', { exact: true }).fill('Retry retained');
      await page.getByRole('button', { name: 'Save draft', exact: true }).click();
      await page.getByRole('button', { name: 'Retry save', exact: true }).waitFor();
      assert.equal(await page.evaluate(k => localStorage.getItem(k), key), null);
      await page.evaluate(() => { globalThis.pilotStorageBlocked = false; });
      await page.getByRole('button', { name: 'Retry save', exact: true }).click();
      await page.waitForFunction(k => JSON.parse(localStorage.getItem(k))?.notes.comment === 'Retry retained', key);
    }

    if (mode === 'write-blocked') {
      await page.getByRole('button', { name: 'Reset…', exact: true }).click();
      await page.getByRole('button', { name: 'Replace saved pilot', exact: true }).click();
      await page.waitForFunction(k => { const d = JSON.parse(localStorage.getItem(k));

        return d?.notes.comment === '' && d.elements.filter(e => e.type === 'image' && !e.isDeleted).length === 2 && !d.elements.some(e => e.type === 'freedraw'); }, key);
    }

    console.log(`Storage browser fault/retry passed: ${mode}`);
    await context.close();
  }
} finally { await browser.close(); await new Promise(r => server.close(r)); }
