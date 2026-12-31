import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import editcopy from '../index.mjs';

const source = (file) => readFileSync(new URL(`../extension/${file}`, import.meta.url), 'utf8');

test('plugin is dev-only and exposes only fixed local assets', () => {
  const plugin = editcopy();
  let middleware;

  assert.equal(plugin.apply, 'serve');
  plugin.configureServer({ middlewares: { use(fn) { middleware = fn; } } });
  let next = false;

  middleware({ url: '/@editcopy-local/../../LICENSE' }, {}, () => { next = true; });
  assert.equal(next, true);
  assert.equal(plugin.transformIndexHtml()[0].attrs.src, '/@editcopy-local/launcher.js');
});

test('manifest has no install host grants, auto content scripts, network or unrelated APIs', () => {
  const manifest = JSON.parse(source('manifest.json'));

  assert.deepEqual(manifest.permissions, ['contextMenus', 'scripting']);
  assert.equal(manifest.host_permissions, undefined);
  assert.equal(manifest.content_scripts, undefined);
  assert.equal(manifest.web_accessible_resources, undefined);
});

function permissionHarness({ granted = true, navigated = false } = {}) {
  const callbacks = {};
  const elements = Object.fromEntries(['status', 'activate', 'revoke', 'selection'].map((id) => [id, {
    addEventListener(event, fn) { callbacks[`${id}:${event}`] = fn; },
  }]));
  const calls = [];
  const selected = { tabId: 7, frameId: 4, url: 'http://localhost:4444/demo' };
  const chrome = {
    permissions: {
      async request(value) { calls.push(['request', value]);

 return granted; },
      async remove(value) { calls.push(['remove', value]); },
    },
    scripting: {
      async executeScript(value) {
        calls.push(['execute', value]);

        return [{ result: navigated ? 'http://other.invalid/' : selected.url, documentId: 'selected-document' }];
      },
    },
  };

  vm.runInNewContext(source('permission.js'), {
    URL, chrome, location: { hash: '#' + encodeURIComponent(JSON.stringify(selected)) },
    document: { querySelector: (selector) => elements[selector.slice(1)] },
  });

  return { calls, elements, click: () => callbacks['activate:click']() };
}

test('permission denial injects nothing', async () => {
  const harness = permissionHarness({ granted: false });

  await harness.click();
  assert.equal(harness.calls.length, 1);
  assert.match(harness.elements.status.textContent, /denied/);
});

test('grant checks selected frame then injects local code into that exact document only', async () => {
  const harness = permissionHarness();

  await harness.click();
  assert.deepEqual(JSON.parse(JSON.stringify(harness.calls)), [
    ['request', { origins: ['http://localhost/*'] }],
    ['execute', { target: { tabId: 7, frameIds: [4] } }],
    ['execute', { target: { tabId: 7, documentIds: ['selected-document'] }, files: ['editor.js'] }],
  ]);
});

test('navigation cancels activation rather than retargeting', async () => {
  const harness = permissionHarness({ navigated: true });

  await harness.click();
  assert.equal(harness.calls.filter(([kind]) => kind === 'execute').length, 1);
  assert.match(harness.elements.status.textContent, /navigated/);
});

test('context menu preserves clicked child frame, not the top frame', () => {
  let onClick;
  let opened;
  const chrome = {
    runtime: { onInstalled: { addListener() {} }, getURL: (path) => `chrome-extension://test/${path}` },
    contextMenus: { onClicked: { addListener(fn) { onClick = fn; } } },
    tabs: { create(value) { opened = value.url; } },
  };

  vm.runInNewContext(source('background.js'), { chrome, URL });
  onClick({ menuItemId: 'editcopy-frame', frameId: 42, frameUrl: 'http://child.invalid/', pageUrl: 'http://parent.invalid/' }, { id: 9 });
  assert.deepEqual(JSON.parse(decodeURIComponent(opened.split('#')[1])), { tabId: 9, frameId: 42, url: 'http://child.invalid/' });
});
