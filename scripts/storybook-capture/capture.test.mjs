import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { marked } from 'marked';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { chromium } from '@playwright/test';
import { select, combinations, filename, links, markdown, baseURL, run, publishReport } from './capture.mjs';

const entries = { a: { id: 'a', type: 'story', title: '<script>[A]', name: 'One', tags: ['smoke'] }, b: { id: 'b', type: 'story', title: 'Other', tags: ['slow'] }, docs: { id: 'docs', type: 'docs' }, hidden: { id: 'hidden', type: 'story', tags: ['!capture'] } };

test('selection is explicit, intersects IDs/tags/text, rejects unknown and docs', () => {
  assert.throws(() => select({ entries }), /Explicit/);
  assert.deepEqual(select({ entries }, { tags: ['smoke'], filter: 'one' }).map(x => x.id), ['a']);
  assert.equal(select({ entries }, {}, true).length, 2);
  for (const id of ['missing', 'docs', 'hidden']) assert.throws(() => select({ entries }, { ids: [id] }), /ineligible/);
  assert.throws(() => select({ entries }, { tags: ['absent'] }), /Unknown/);
  assert.throws(() => select({ entries }, { ids: ['a'], filter: 'Other' }), /no eligible/);
});
test('combinations, URLs, filename isolation and metadata escaping', () => {
  const combos = combinations({});

  assert.equal(combos.length, 12);
  assert.deepEqual([combos[2].width, combos[2].height], [844, 390]);
  assert.throws(() => combinations({ sizes: ['../phone'] }), /invalid/);
  assert.throws(() => combinations({ themes: ['light', 'light'] }), /unique/);
  const a = filename('../a/b', combos[0]), b = filename('../a?b', combos[0]);

  assert.notEqual(a, b); assert(!a.includes('/')); assert(!a.startsWith('.'));
  assert.notEqual(a, filename('../a/b', combos[1]));
  const urls = links(baseURL('https://example.test/prefix'), 'a&b/#', 'dark');

  assert.equal(new URL(urls.canvas).pathname, '/prefix/iframe.html');
  assert.equal(new URL(urls.canvas).searchParams.get('id'), 'a&b/#');
  assert.equal(new URL(urls.manager).searchParams.get('path'), '/story/a&b/#');
  assert.throws(() => baseURL('https://secret@host/'), /credentials/);
  const md = markdown({ status: 'partial', metadata: { build: '<script>\n![bad](x)' }, captures: [{ story: entries.a, ...combos[0], ...urls, file: a, status: 'success' }, { story: entries.b, ...combos[0], ...urls, status: 'failed', error: '<error>' }] });

  assert(!md.includes('<script>')); assert(md.includes('&#60;')); assert(md.includes('Direct canvas')); assert(md.includes(a)); assert(md.includes('Failure:')); assert(md.includes('partial'));
});
test('capture isolates pages, waits for completion, records errors, refuses overwrite, validates remote handoff', async t => {
  const visited = [];
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');

    visited.push(url.pathname + url.search);
    res.setHeader('Content-Type', url.pathname === '/index.json' ? 'application/json' : 'text/html');

    if (url.pathname === '/index.json') return res.end(JSON.stringify({ entries: { ...entries, fail: { id: 'fail', type: 'story' }, wait: { id: 'wait', type: 'story' } } }));

    const id = url.searchParams.get('id');

    res.end(`<div id="storybook-root">Real fixture</div><script>window.__STORYBOOK_ADDONS_CHANNEL__={emit(){}}; setTimeout(()=>window.__STORYBOOK_ADDONS_CHANNEL__.emit('storyFinished',{storyId:${JSON.stringify(id)},status:${JSON.stringify(id === 'fail' ? 'error' : 'success')}}),50); ${id === 'wait' ? 'window.__captureFinished=null;window.__STORYBOOK_ADDONS_CHANNEL__.emit=()=>{};' : ''}</script>`);
  });

  // Register cleanup before any acquisition that can reject (including launch).
  t.after(() => new Promise(done => server.close(done)));
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  const home = await mkdtemp(join(process.env.HOME, 'storybook-capture-test-'));

  t.after(() => rm(home, { recursive: true, force: true }));
  const browser = await chromium.launch({ executablePath: process.env.CAPTURE_BROWSER });

  t.after(() => browser.close());
  const config = { baseUrl: `http://127.0.0.1:${server.address().port}`, outputDir: join(home, 'out'), sourceRevision: 'unit-test-source', buildIdentity: 'fixture', renderer: 'html', selection: { ids: ['a', 'fail', 'wait'] }, sizes: ['phone'], themes: ['light'], orientations: ['portrait'], timeoutMs: 700 };

  {
    const result = await run(config, { browser });

    assert.equal(result.status, 'partial');
    assert.equal(result.captures[0].status, 'success');
    assert.match(result.captures.find(c => c.story.id === 'fail').error, /render\/play/);
    assert.match(result.captures.find(c => c.story.id === 'wait').error, /Timeout/);
    assert.equal(browser.contexts().length, 0);
    assert.equal(visited.filter(v => v.startsWith('/iframe.html')).length, 3);
    assert(!visited.some(v => v.includes('id=b')));
    await assert.rejects(run(config, { browser }), /EEXIST/);
    await assert.rejects(run({ ...config, selection: { ids: ['nope'] } }, { browser }), /Unknown/);
    const failingBrowser = { version: () => browser.version(), newContext: async options => {
      const context = await browser.newContext(options), newPage = context.newPage.bind(context);

      context.newPage = async () => { const page = await newPage();

          page.screenshot = async () => { throw Error('Simulated screenshot write failure'); };

          return page; };

      return context;
    } };
    const captureFailure = await run({ ...config, outputDir: join(home, 'capture-failure'), selection: { ids: ['a'] } }, { browser: failingBrowser });

    assert.equal(captureFailure.status, 'failed');
    assert.match(captureFailure.captures[0].error, /Simulated screenshot/);
    assert(!captureFailure.captures[0].file);
    const image = result.captures[0];

    assert((await readFile(join(config.outputDir, image.file))).length > 100);
    const receiptPath = join(home, 'receipts.json');
    const receipt = { sha256: image.sha256, bytes: image.bytes, key: `private/run/${image.file}`, etag: 'external-receipt', reference: 'https://private.example.test/media/image.png?X-Amz-Signature=secret' };

    await writeFile(receiptPath, JSON.stringify({ [image.file]: receipt }));
    await assert.rejects(publishReport(config.outputDir, receiptPath), /durable/);
    receipt.reference = 's3://private-bucket/private/run/image.png';
    await writeFile(receiptPath, JSON.stringify({ [image.file]: receipt }));
    await publishReport(config.outputDir, receiptPath);
    assert((await readFile(join(config.outputDir, 'catalog.remote.md'), 'utf8')).includes(receipt.reference));
    await assert.rejects(publishReport(config.outputDir, receiptPath), /EEXIST/);
  }
});

// Parse actual Markdown tokens: text containment alone misses truncated URLs.
test('Markdown preserves complete manager, canvas and durable image destinations', () => {
  const combo = combinations({})[0];

  for (const path of ['deploy)/', 'deploy(/', "deploy'()/"]) {
    const urls = links(baseURL('https://example.test/' + path), 'a', 'light');

    for (const reference of ['https://private.example.test/image).png', 's3://private-bucket/image(.png', "https://private.example.test/image'().png"]) {
      const md = markdown({ status: 'complete', metadata: {}, captures: [{ story: entries.a, ...combo, ...urls, file: 'image.png', status: 'success' }] }, { 'image.png': reference });
      const destinations = [];

      marked.walkTokens(marked.lexer(md), token => {
        if (token.type === 'link' || token.type === 'image') destinations.push(token.href);
      });
      const encoded = value => value.replace(/[()']/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());

      assert.deepEqual(destinations, [urls.manager, urls.canvas, reference].map(encoded));
      assert.deepEqual(destinations.map(decodeURI), [urls.manager, urls.canvas, reference].map(decodeURI));
    }
  }
});

test('browser-launch failure exits promptly after cleaning up the fixture server', async () => {
  // A fresh Node test runner must not inherit its parent's worker context.
  const env = { ...process.env, CAPTURE_BROWSER: '/nonexistent-storybook-capture-browser' };

  delete env.NODE_TEST_CONTEXT;
  await assert.rejects(promisify(execFile)(process.execPath, [
    '--test', '--test-name-pattern=^capture isolates pages', 'scripts/storybook-capture/capture.test.mjs',
  ], { env, timeout: 15000 }), error => {
    assert.equal(error.killed, false, 'test must exit itself, not hit the subprocess timeout');
    assert.equal(error.code, 1);
    assert.match(error.stdout + error.stderr, /executable doesn't exist/i);

    return true;
  });
});
