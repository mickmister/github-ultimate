import test from 'node:test';
import assert from 'node:assert/strict';
import { inlinePreviewURL, discoverableInlinePreviewURL } from '../src/reviews/inline-preview-policy.ts';

const canvas = 'https://revpilot.example:8443/ui/review-canvas/?request=exact';
const preview = 'https://revpilot.example:8443/ui/storybook/iframe.html?id=plain--story&viewMode=story';

void test('actual canvas tuple and ordinary discovered pages, not framework dependent', () => {
  assert.equal(inlinePreviewURL(preview, canvas), preview);
  assert.equal(inlinePreviewURL('../storybook/iframe.html?id=plain--story&viewMode=story', canvas), preview);

  for (const path of ['/previews/landing.html', '/preview/vanilla/', '/products/demo.html', '/demo/ordinary-page']) {
    const url = new URL(path, canvas).href;

    assert.equal(inlinePreviewURL(url, canvas), url);
  }

  for (const raw of [preview.replace(':8443', ''), preview.replace('https:', 'http:'), preview.replace('revpilot', 'pages'), '/', '/ui/', '/ui/index.html', '/ui/review-canvas/', '/connections.html', '/auth/storybook/index.html', '/ui/admin/preview/a.html', '/api/preview/a.html', '/ui/settings/', '/ui/chats', '/previews/login.html', '/previews/%61dmin/a.html', '/ui/storybook/iframe.html?access_token=x', '/previews/a.html?redirect_uri=x', '/preview/a?session=x', 'https://user:pass@revpilot.example:8443/previews/a.html', 'javascript:alert(1)', '/ui/storybook%5c/iframe.html']) {
    assert.equal(inlinePreviewURL(raw, canvas), undefined, raw);
    assert.equal(discoverableInlinePreviewURL(raw, canvas), undefined, raw);
  }
});

void test('base-mismatch discovery exception is limited to known safe preview paths', () => {
  for (const path of ['/previews/landing.html', '/preview/vanilla/', '/ui/preview/demo', '/ui/storybook/iframe.html']) {
    const url = new URL(path, canvas).href;

    assert.equal(discoverableInlinePreviewURL(url, canvas), url);
  }

  for (const path of ['/products/demo.html', '/demo/ordinary-page', '/ui/unknown-route', '/ui/ordinary.html']) {
    assert.equal(discoverableInlinePreviewURL(path, canvas), undefined, path);
  }
});
