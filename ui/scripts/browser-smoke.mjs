import { chromium } from '@playwright/test';
import { assertContrast } from './contrast.mjs';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { previewPrefix, staticPreview } from './static-preview.mts';
import { controlledRuntime } from './controlled-runtime.mjs';
import { discoverRoutes, routeFiles } from './export-web.mts';
import assert from 'node:assert/strict';

const root = resolve(process.env.UI_EXPORT_DIR || 'dist');
const prefix = previewPrefix(process.env.EXPO_BASE_URL || '');

if (prefix) {
  const metadata = JSON.parse(await readFile(resolve(root, 'build.json'), 'utf8'));

  for (const [field, expected] of Object.entries({ kind: 'expo-ui', basePath: prefix, repository: process.env.GITHUB_REPOSITORY, branch: process.env.GITHUB_REF_NAME, sha: process.env.GITHUB_SHA })) { assert.ok(expected, `Missing expected ${field}`); assert.equal(metadata[field], expected, `Export identity ${field}`); }
}

// Validate real runtime is present, even though controlled tests intercept it.
assert.ok((await readFile(resolve(root, 'extension-runtime.js'), 'utf8')).includes('piWebExtension'));
const server = staticPreview(root, prefix);

await new Promise(r => server.listen(0, '127.0.0.1', r));
const browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}) });

try {
  // Also load the actual production runtime without the controlled transport.
  // No credential host or inference is supplied; this proves module startup and
  // cold/reload ownership, not connected-provider acceptance.
  const real = await browser.newContext();

  // Match the controlled context's cache-disabled request interception while
  // passing every resource through to the actual static server unchanged.
  await real.route('**/*', route => route.continue());

  try {
    const page = await real.newPage(); const errors = [];

    page.on('pageerror', error => errors.push(error.stack || error.message));
    page.on('console', message => { if (message.type() === 'error') errors.push(`${message.text()} at ${message.location().url}`); });
    page.on('requestfailed', request => errors.push(`Request failed: ${request.url()} ${request.failure()?.errorText}`));
    page.on('response', response => { if (response.status() >= 400) errors.push(`HTTP ${response.status()}: ${response.url()}`); });
    const base = `http://127.0.0.1:${server.address().port}` + prefix;

    for (const route of discoverRoutes(await routeFiles(fileURLToPath(new URL('../src/app', import.meta.url))))) {
      await page.goto(base + (route === '/' ? '/' : route + '/') + '?repository=owner%2Frepo&workspace=main', { waitUntil: 'networkidle' });

      for (let attempt = 0; attempt < 2; attempt++) {
        await page.waitForFunction(() => window.piWebExtension?.protocolVersion === 2, undefined, { timeout: 15000 });
        assert.ok(await page.locator('#root').innerText(), `Real runtime cold route ${route}`);
        assert.deepEqual(errors, [], `Real runtime cold/reload errors on ${route}`);

        if (!attempt) await page.reload({ waitUntil: 'networkidle' });
      }
    }

    console.log(`Real runtime cold/reload routes passed at ${prefix || '/'}`);
  } finally { await real.close(); }

  // Real exported workspace picker, controlled authorized metadata. No screenshots
  // or recording: prove selection, retry, keyboard, rotation and persisted scope.
  for (const viewport of [{ width: 390, height: 844 }, { width: 844, height: 390 }, { width: 820, height: 1180 }, { width: 1180, height: 820 }, { width: 1440, height: 900 }, { width: 900, height: 1440 }]) {
    const context = await browser.newContext({ viewport, colorScheme: 'dark' });

    await context.route('**/extension-runtime.js', route => route.fulfill({ contentType: 'text/javascript', body: controlledRuntime }));

    try {
      const page = await context.newPage(); const errors = [];

      page.on('pageerror', error => errors.push(error.message));
      const base = `http://127.0.0.1:${server.address().port}` + prefix;

      await page.goto(base + '/', { waitUntil: 'networkidle' });
      const table = page.getByRole('table', { name: 'Authorized workspaces', exact: true });

      await table.waitFor();
      assert.equal(await page.getByRole('textbox', { name: 'Repository', exact: true }).count(), 0);
      assert.equal(await page.getByRole('textbox', { name: 'Workspace', exact: true }).count(), 0);
      await page.getByText('Controlled inference · test-model', { exact: true }).click();
      await page.getByText('Controlled storage', { exact: true }).click();
      const apply = page.getByRole('button', { name: 'Use selected connections', exact: true });

      assert.equal(await apply.isDisabled(), true, 'Require explicit authorized workspace selection');
      const bounds = await table.boundingBox();

      assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= viewport.width + 1, `Workspace table fits ${viewport.width}x${viewport.height}`);
      await assertContrast(page, `workspace table ${viewport.width}x${viewport.height}`);
      const search = page.getByRole('textbox', { name: 'Filter workspaces', exact: true });

      await search.fill('main');
      assert.equal(await table.getByRole('row').count(), 2, 'Header plus matching workspace');
      const select = page.getByRole('button', { name: 'Select workspace main in owner/repo', exact: true });

      await select.focus(); await select.press('Space');
      assert.equal(await select.getAttribute('aria-pressed'), 'true');
      await page.setViewportSize({ width: viewport.height, height: viewport.width });
      assert.equal(await search.inputValue(), 'main');
      assert.equal(await select.getAttribute('aria-pressed'), 'true', 'Selection survives rotation');
      await page.evaluate(() => { globalThis.__workspaceDiscoveryError = true; });
      await page.getByRole('button', { name: 'Refresh workspaces', exact: true }).click();
      await page.getByText('Controlled workspace discovery unavailable', { exact: true }).waitFor();
      assert.equal(await apply.isDisabled(), true);
      assert.equal(await table.count(), 0, 'Failed refresh does not present old authorized rows as current');
      await page.evaluate(() => { globalThis.__workspaceDiscoveryError = false; });
      await page.getByRole('button', { name: 'Refresh workspaces', exact: true }).click();
      await table.waitFor();
      assert.equal(await page.getByText('Controlled workspace discovery unavailable', { exact: true }).count(), 0);
      assert.equal(await select.getAttribute('aria-pressed'), 'true');
      await apply.click();
      await page.waitForURL(url => url.searchParams.get('repository') === 'owner/repo' && url.searchParams.get('workspace') === 'main');
      await page.getByRole('button', { name: 'Start new chat', exact: true }).waitFor();
      await page.reload({ waitUntil: 'networkidle' });
      await page.getByRole('button', { name: 'Start new chat', exact: true }).waitFor();
      assert.equal(new URL(page.url()).searchParams.get('workspace'), 'main');
      assert.deepEqual(errors, []);
      console.log(`Controlled workspace table selection/retry/rotation/reload passed: ${viewport.width}x${viewport.height}`);
    } finally { await context.close(); }
  }

  for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    for (const colorScheme of ['dark', 'light']) {
    const context = await browser.newContext({ viewport, colorScheme, ...(process.env.SMOKE_VIDEO_DIR && viewport.width === 390 && colorScheme === 'dark' ? { recordVideo: { dir: process.env.SMOKE_VIDEO_DIR, size: viewport } } : {}) });

    await context.route('**/extension-runtime.js', route => route.fulfill({ contentType: 'text/javascript', body: controlledRuntime }));
    const page = await context.newPage(); const errors = [];

    page.on('pageerror', error => errors.push(error.stack || error.message));
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    page.on('requestfailed', request => errors.push(`Request failed: ${request.url()} ${request.failure()?.errorText}`));
    page.on('response', response => { if (response.status() >= 400) errors.push(`HTTP ${response.status()}: ${response.url()}`); });
    const origin = `http://127.0.0.1:${server.address().port}`; const base = origin + prefix;

    if (prefix) assert.equal((await fetch(origin + '/')).status, 404, 'No root fallback');

    for (const route of discoverRoutes(await routeFiles(fileURLToPath(new URL('../src/app', import.meta.url))))) {
      const cold = await context.newPage(); const coldErrors = [];

      cold.on('pageerror', error => coldErrors.push(error.message));
      cold.on('console', message => { if (message.type() === 'error') coldErrors.push(message.text()); });
      cold.on('requestfailed', request => coldErrors.push(`Request failed: ${request.url()} ${request.failure()?.errorText}`));
      cold.on('response', response => { if (response.status() >= 400) coldErrors.push(`HTTP ${response.status()}: ${response.url()}`); });
      await cold.goto(base + (route === '/' ? '/' : route + '/') + '?repository=owner%2Frepo&workspace=main', { waitUntil: 'networkidle' });

      for (let attempt = 0; attempt < 2; attempt++) {
        assert.equal(new URL(cold.url()).pathname.replace(/\/$/, ''), prefix + (route === '/' ? '' : route));
        assert.equal(new URL(cold.url()).searchParams.get('repository'), 'owner/repo');
        assert.equal(new URL(cold.url()).searchParams.get('workspace'), 'main');
        await cold.waitForFunction(() => Boolean(document.querySelector('#root')?.textContent), undefined, { timeout: 15000 });

        if (route === '/settings') await cold.getByText('Haptic feedback', { exact: true }).waitFor({ state: 'visible' });

        if (route === '/chats') {
          const screen = cold.getByTestId('chats-screen');

          await screen.waitFor({ state: 'visible' });
          await screen.getByRole('button', { name: 'New chat', exact: true }).waitFor({ state: 'visible' });
          await screen.getByText('Refresh chats', { exact: true }).waitFor({ state: 'visible' });
        }

        // The client shell can paint before ConversationProvider's passive effect
        // appends its module script. networkidle/root text do not prove runtime
        // readiness: reloading then can abort that first module request.
        await cold.waitForFunction(() => window.piWebExtension?.protocolVersion === 2, undefined, { timeout: 15000 });
        assert.ok(await cold.locator('#root').innerText(), `Rendered cold route ${route}`);
        await cold.waitForFunction(scheme => document.documentElement.classList.contains(scheme), colorScheme);

        if (['/', '/settings', '/chats'].includes(route)) await assertContrast(cold, `${colorScheme} ${viewport.width} ${route} cold/reload ${attempt}`);

        assert.notEqual(await cold.evaluate(() => globalThis.__EXPO_ROUTER_HYDRATE__), true, 'Client mount, not hydration');
        assert.deepEqual(coldErrors, [], `Cold/reload errors on ${route}`);

        if (!attempt) await cold.reload({ waitUntil: 'networkidle' });
      }

      await cold.close();
    }

    await page.goto(base + '/', { waitUntil: 'networkidle' });
    const scripts = await page.locator('script[src]').evaluateAll(nodes => nodes.map(node => node.src));

    assert.ok(scripts.length > 0); for (const script of scripts) assert.ok(script.startsWith(base + '/'), 'Exact build base');
    // Metro may extract a common chunk before the application entry. Check the
    // emitted application scripts collectively, not whichever tag comes first.
    const appBundles = await Promise.all(scripts.filter(script => script.includes('/_expo/static/js/')).map(async script => (await fetch(script)).text()));

    if (prefix) assert.ok(appBundles.some(bundle => bundle.includes(`\\"baseUrl\\":\\"${prefix}\\"`) || bundle.includes(JSON.stringify(prefix))), 'Emitted Expo base URL');

    await page.getByText('Controlled inference · test-model', { exact: true }).waitFor();
    await assertContrast(page, `${colorScheme} ${viewport.width} setup`);
    await page.getByText('Controlled inference · test-model', { exact: true }).click();
    await page.getByText('Controlled storage', { exact: true }).click();
    await page.getByRole('table', { name: 'Authorized workspaces', exact: true }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Use selected connections', exact: true }).isDisabled(), true);
    await page.getByRole('button', { name: 'Select workspace main in owner/repo', exact: true }).click();
    await assertContrast(page, `${colorScheme} ${viewport.width} selected connections and workspace table`);

    if (process.env.CONTRAST_SCREENSHOT_DIR) {
      const { mkdir } = await import('node:fs/promises');

      await mkdir(process.env.CONTRAST_SCREENSHOT_DIR, { recursive: true });
      await page.screenshot({ path: `${process.env.CONTRAST_SCREENSHOT_DIR}/after-${colorScheme}-${viewport.width}.png`, fullPage: true });
    }

    await page.getByText('Use selected connections', { exact: true }).click();
    await page.getByRole('button', { name: 'Start new chat', exact: true }).click();
    const input = page.locator('textarea'); const send = page.getByRole('button', { name: 'Send message', exact: true });

    await input.fill('   '); await input.press('Enter'); assert.equal(await input.inputValue(), '   '); assert.equal(await input.evaluate(el => el === document.activeElement), true);
    await input.fill('first'); await input.press('Shift+Enter'); await input.press('x'); assert.equal(await input.inputValue(), 'first\nx');
    await input.fill('IME draft'); await input.evaluate(el => { el.dispatchEvent(new CompositionEvent('compositionstart', { bubbles:true })); el.dispatchEvent(new KeyboardEvent('keydown', { key:'Enter', isComposing:true, bubbles:true, cancelable:true })); el.dispatchEvent(new CompositionEvent('compositionend', { bubbles:true })); el.dispatchEvent(new KeyboardEvent('keydown', { key:'Enter', keyCode:229, bubbles:true, cancelable:true })); }); assert.equal(await input.inputValue(), 'IME draft'); assert.equal(await input.evaluate(el => el === document.activeElement), true);
    await assertContrast(page, `${colorScheme} ${viewport.width} composer draft`);

    // Deterministic DOM lifecycle events, not timing-dependent headless tab focus.
    // The exported app's real web adapter/provider/controller receives these;
    // only credential/chat transport is controlled, as in the rest of this flow.
    for (const lifecycle of ['visibility', 'bfcache']) {
      await page.evaluate(kind => {
        if (kind === 'visibility') {
          Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
          document.dispatchEvent(new Event('visibilitychange'));
        } else window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
      }, lifecycle);
      await input.fill(`Retained ${lifecycle} draft`);
      await input.press('Enter');
      assert.equal(await input.inputValue(), `Retained ${lifecycle} draft`, 'Background submission rejected');
      assert.equal(await page.evaluate(() => Object.values(JSON.parse(localStorage.getItem('controlled-chat-history'))).flatMap(chat => chat.messages).length), 0);
      await page.evaluate(kind => {
        if (kind === 'visibility') {
          delete document.visibilityState;
          document.dispatchEvent(new Event('visibilitychange'));
        } else window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
      }, lifecycle);
      await page.waitForFunction(() => document.querySelector('[aria-label="Send message"]')?.getAttribute('aria-disabled') !== 'true');
      assert.equal(await input.inputValue(), `Retained ${lifecycle} draft`);
      assert.equal(await page.evaluate(() => Object.values(JSON.parse(localStorage.getItem('controlled-chat-history'))).flatMap(chat => chat.messages).length), 0, 'No implicit submission');
    }

    console.log(`Web visibility + bfcache lifecycle resumed sending: ${colorScheme} ${viewport.width}px (controlled transport)`);
    await input.fill('Message A'); await input.evaluate(el => { for (let n=0;n<2;n++) el.dispatchEvent(new KeyboardEvent('keydown', {key:'Enter',bubbles:true,cancelable:true})); });
    await page.getByText('Message A', { exact:true }).waitFor(); assert.equal(await page.getByText('Message A', {exact:true}).count(), 1); assert.equal(await input.inputValue(), ''); assert.equal(await input.evaluate(el => el === document.activeElement), false); assert.equal(await send.isDisabled(), true);
    await input.fill('A next draft'); await input.press('Enter'); assert.equal(await input.inputValue(), 'A next draft');

    async function sidebar() { if (viewport.width < 768) await page.getByRole('button', {name:'Open sidebar',exact:true}).click(); }

    await sidebar(); await page.getByRole('button', {name:'New chat',exact:true}).click();
    await input.fill('Message B'); await send.click();
    await page.getByText('Controlled response: Message B', {exact:true}).waitFor();
    await assertContrast(page, `${colorScheme} ${viewport.width} new assistant Markdown`);

    if (process.env.CONTRAST_SCREENSHOT_DIR) await page.screenshot({ path: `${process.env.CONTRAST_SCREENSHOT_DIR}/browser-controlled-response-${colorScheme}-${viewport.width}.png`, fullPage: true });

    assert.equal(await page.getByText('Controlled response: Message A', {exact:true}).count(), 0);
    await sidebar(); await page.getByRole('button', {name:'Open chat Chat 1',exact:true}).click();
    await page.getByText('Controlled response: Message A', {exact:true}).waitFor(); assert.equal(await input.inputValue(), 'A next draft');
    await sidebar(); await page.getByRole('button', {name:'Open chat Chat 2',exact:true}).click();
    await page.evaluate(() => { globalThis.__smokeDocument = 'same-document'; });
    await sidebar(); await page.getByRole('button', {name:'All chats',exact:true}).click();
    await page.waitForURL(url => url.pathname === prefix + '/chats');
    assert.equal(await page.evaluate(() => globalThis.__smokeDocument), 'same-document');
    assert.equal(new URL(page.url()).searchParams.get('workspace'), 'main');
    await page.goBack(); await page.waitForURL(url => url.pathname === prefix + '/');
    assert.equal(await page.evaluate(() => globalThis.__smokeDocument), 'same-document');
    assert.equal(new URL(page.url()).searchParams.get('repository'), 'owner/repo');
    await page.goForward(); await page.waitForURL(url => url.pathname.replace(/\/$/, '') === prefix + '/chats');
    assert.equal(await page.evaluate(() => globalThis.__smokeDocument), 'same-document');
    assert.equal(new URL(page.url()).searchParams.get('workspace'), 'main');
    await page.goBack(); await page.waitForURL(url => url.pathname === prefix + '/');
    await page.reload({ waitUntil:'domcontentloaded' });
    await page.getByText('Controlled response: Message B', {exact:true}).waitFor();
    assert.equal(await page.getByText('Controlled response: Message A', {exact:true}).count(), 0);
    const beforeSwitch = await assertContrast(page, `${colorScheme} ${viewport.width} restored Markdown`);

    if (process.env.CONTRAST_SCREENSHOT_DIR) await page.screenshot({ path: `${process.env.CONTRAST_SCREENSHOT_DIR}/browser-controlled-reload-${colorScheme}-${viewport.width}.png`, fullPage: true });

    const switchedScheme = colorScheme === 'dark' ? 'light' : 'dark';

    await page.emulateMedia({ colorScheme: switchedScheme });
    await page.waitForFunction(scheme => document.documentElement.classList.contains(scheme), switchedScheme);
    const afterSwitch = await assertContrast(page, `${switchedScheme} ${viewport.width} live theme switch`);
    const assistant = rows => rows.find(row => row.text === 'Controlled response: Message B');

    assert.ok(assistant(beforeSwitch), 'Restored assistant text measured');
    assert.ok(assistant(afterSwitch), 'Switched assistant text measured');
    assert.notEqual(assistant(beforeSwitch).color, assistant(afterSwitch).color, 'Foreground actually switched');
    assert.notDeepEqual(assistant(beforeSwitch).surface, assistant(afterSwitch).surface, 'Actual screen surface switched');
    await page.getByText('Recent chats up to date', {exact:true}).first().waitFor();
    assert.deepEqual(errors, [], `Strict errors at ${viewport.width}px`); await context.close();
    console.log(`Controlled multi-chat browser flow passed: ${colorScheme} ${viewport.width}px at ${prefix || '/'}`);
    }
  }
} finally { await browser.close(); await new Promise(r => server.close(r)); }
