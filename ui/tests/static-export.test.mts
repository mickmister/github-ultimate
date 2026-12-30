import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { discoverRoutes, generateShells, routeFiles } from '../scripts/export-web.mts';
import { staticPreview } from '../scripts/static-preview.mts';

const prefix = '/github-ultimate/previews/b-shell-test-0123456789abcdef/ui';
const shell = (base: string) => `<html><div id="root"></div><script src="${base}/_expo/app.js"></script></html>`;

void test('Expo inventory selects web, collapses groups/index, expands arrays and ignores non-screens', () => {
  assert.deepEqual(discoverRoutes([
    './_layout.tsx', './_layout.web.tsx', './index.tsx', './index.web.tsx',
    './native.ios.tsx', './native.android.tsx', './native.native.tsx',
    './(a,b)/_layout.tsx', './(a,b)/nested/index.tsx', './(a,b)/nested/other.tsx',
    './chats.tsx', './chats.web.tsx', './chats.native.tsx',
    './+html.tsx', './+native-intent.tsx', './+middleware.ts', './data+api.ts', './+not-found.tsx',
  ]), ['/', '/chats', '/nested', '/nested/other']);
  // Expo itself requires a universal sibling even for web-only screen files.
  assert.throws(() => discoverRoutes(['./index.tsx', './only.web.tsx']), /fallback sibling/);
  assert.deepEqual(discoverRoutes(['./index.tsx', './chats.tsx', './chats.js']), ['/', '/chats']);
});
void test('only a whole terminal index segment is removed, never an ordinary name suffix', () => {
  assert.deepEqual(discoverRoutes([
    './index.tsx', './codeindex.tsx', './nested/codeindex.tsx', './nested/index.tsx',
    './(group)/index.tsx', './(group)/grouped/index.tsx', './(group)/codeindex.tsx',
  ]), ['/', '/codeindex', '/grouped', '/nested', '/nested/codeindex']);
});
void test('dynamic routes and unsafe names fail explicitly, including dynamic layout parents', () => {
  for (const file of ['./[id].tsx', './[...all].tsx', './[id]/_layout.tsx']) {
    assert.throws(() => discoverRoutes(['./index.tsx', file, './[id]/child.tsx']), /Dynamic route.*enumerated/);
  }

  assert.throws(() => discoverRoutes(['./index.tsx', './bad%20name.tsx']), /Unsafe route/);
  assert.throws(() => discoverRoutes(['./index.tsx', './(' + Array(2002).fill('x').join(',') + ')/x.tsx']), /expansion/);
});
void test('repository inventory is discovered without loading TSX', async () => {
  assert.deepEqual(discoverRoutes(await routeFiles(fileURLToPath(new URL('../src/app', import.meta.url)))), ['/', '/attachments', '/capabilities', '/chats', '/connections', '/model-picker', '/review-canvas', '/review-pilot', '/settings']);
});
void test('shells are identical/idempotent; unsafe, reserved and asset collisions fail before writes', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'shell-test-'));

  try {
    await mkdir(join(dir, '_expo')); await writeFile(join(dir, '_expo/app.js'), 'app');
    await writeFile(join(dir, 'index.html'), shell(prefix));

    for (const routes of [['/', '/safe', '/assets'], ['/', '/safe', '/build.json'], ['/', '/safe', '/../x'], ['/', '/safe', '/Foo', '/foo'], ['/', '/safe', '/Foo/one', '/foo/two'], ['/', '/safe', '/_expo']]) {
      await assert.rejects(generateShells(dir, routes, prefix));
      assert.ok(!(await readdir(dir)).includes('safe'));
    }

    await mkdir(join(dir, 'asset')); await writeFile(join(dir, 'asset/logo.png'), 'logo');
    await assert.rejects(generateShells(dir, ['/', '/safe', '/asset'], prefix), /asset directory/);
    await assert.rejects(generateShells(dir, ['/', '/safe'], '/other'), /physical base/);
    const routes = ['/', '/chats', '/nested/child'];

    await generateShells(dir, routes, prefix); await generateShells(dir, routes, prefix);
    for (const route of routes.slice(1)) assert.equal(await readFile(join(dir, route, 'index.html'), 'utf8'), shell(prefix));
    await writeFile(join(dir, 'chats/index.html'), 'prerender');
    await assert.rejects(generateShells(dir, routes, prefix), /overwrites/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
void test('real static server uses directory indexes, retains query on redirect and never falls back', async () => {
  for (const base of ['', prefix]) {
    const dir = await mkdtemp(join(tmpdir(), 'server-test-'));

    await writeFile(join(dir, 'index.html'), shell(base));
    await generateShells(dir, ['/', '/chats'], base);
    const server = staticPreview(dir, base);

    await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
    const address = server.address();

    assert.ok(address && typeof address !== 'string');
    const origin = `http://127.0.0.1:${address.port}`;

    try {
      const redirect = await fetch(origin + base + '/chats?repository=a%2Fb&workspace=main', { redirect: 'manual' });

      assert.equal(redirect.status, 301);
      assert.equal(redirect.headers.get('location'), base + '/chats/?repository=a%2Fb&workspace=main');

      for (const route of ['/', '/chats/', '/chats']) {
        const response = await fetch(origin + base + route);

        assert.equal(response.status, 200); assert.equal(await response.text(), shell(base));
      }

      for (const path of ['/unknown', '/unknown/', '/missing.js', '/chats/missing.css', '/chats.html', '/%2e%2e/nope']) assert.equal((await fetch(origin + base + path)).status, 404, path);

      if (base) for (const path of ['/', '/chats/', base + '-other/chats/']) assert.equal((await fetch(origin + path)).status, 404);
    } finally { await new Promise<void>(r => server.close(() => r())); await rm(dir, { recursive: true, force: true }); }
  }
});
