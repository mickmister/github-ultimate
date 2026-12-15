import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, writeFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { chromium, webkit } from '@playwright/test';
import { openSearch, httpRangeTransport } from './reader.mjs';

const repo = new URL('../../', import.meta.url).pathname;
const wasmBinary = await readFile(new URL('node_modules/@journeyapps/wa-sqlite/dist/wa-sqlite-async.wasm', import.meta.url));
const queries = [
  { query: 'Source blob integrity mismatch.' },
  { query: 's3Read', pathGlob: 'src/s3-protocol.ts', context: 2 },
  { query: 's3read', ignoreCase: true },
  { query: 's3Read|s3Upload', regex: true },
  { query: 'import\\.meta', regex: true },
  { query: 'operation.*s3Read', regex: true, pathGlob: 'src/s3-protocol.ts' },
  { query: '=>', pathGlob: 'src/s3-protocol.ts' },
  { query: 'unlikelyMissingIdentifierForSearchProof_9a86' },
  { query: 'If-None-Match' },
  { query: "z.literal('s3Read')", pathGlob: 'src/s3-protocol.ts' },
  { query: '^$', regex: true, pathGlob: 'src/s3-protocol.ts' },
  { query: 'allowRead', limit: 3 },
];

test('baseline fails closed at opening cap; bounded committed fixture agrees with git grep in Node and browsers', { timeout: 180000 }, async t => {
  await mkdir('output', { recursive: true });
  const run = await mkdtemp('output/run-');
  const fullIndex = `${run}/baseline`;
  execFileSync('python3', ['index.py', '--repo', repo, '--output', fullIndex]);
  const fullManifest = JSON.parse(await readFile(`${fullIndex}/manifest.json`));
  const fullDatabase = await readFile(`${fullIndex}/source.sqlite`);
  let openingBytes = 0, openingRequests = 0;
  const started = performance.now();
  await assert.rejects(openSearch(fullManifest, async (start, end) => {
    openingBytes += end - start; openingRequests++;
    return new Uint8Array(fullDatabase.subarray(start, end));
  }, { wasmBinary }), /Search download budget exhausted/);
  assert.equal(openingBytes, 4 * 1024 * 1024);
  console.log(JSON.stringify({ baselineOpening: { files: fullManifest.files, sourceBytes: fullManifest.sourceBytes, bytes: openingBytes, requests: openingRequests, ms: performance.now() - started, result: 'fail-closed: unchanged 4MiB cap' } }));
  // Smaller committed fixture, NOT full baseline qualification.
  const fixtureRepo = `${run}/repo`;
  await mkdir(`${fixtureRepo}/src`, { recursive: true });
  execFileSync('git', ['init', '-q', fixtureRepo]);
  for (const path of ['src/s3-protocol.ts', 'src/s3-connections.ts', 'src/connections.ts']) {
    await writeFile(`${fixtureRepo}/${path}`, execFileSync('git', ['-C', repo, 'show', `${fullManifest.commit}:${path}`]));
  }
  execFileSync('git', ['-C', fixtureRepo, 'add', '.']);
  execFileSync('git', ['-C', fixtureRepo, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'bounded baseline excerpt']);
  const index = `${run}/snapshot`;
  const summary = JSON.parse(execFileSync('python3', ['index.py', '--repo', fixtureRepo, '--output', index], { encoding: 'utf8' }));
  const manifest = JSON.parse(await readFile(`${index}/manifest.json`, 'utf8'));
  const database = await readFile(`${index}/source.sqlite`);
  const indexedLines = JSON.parse(execFileSync('python3', ['-c', 'import sqlite3,json,sys; print(json.dumps({p: b.count(chr(10)) + int(bool(b) and not b.endswith(chr(10))) for p,b in sqlite3.connect(sys.argv[1]).execute("SELECT path,body FROM source")}))', `${index}/source.sqlite`], { encoding: 'utf8' }));
  function expected(options) {
    const args = ['-C', fixtureRepo, 'grep', '-I', '-n', '--no-column', '--no-color', ...(options.ignoreCase ? ['-i'] : []), options.regex ? '-E' : '-F', '-e', options.query, manifest.commit, '--', ...(options.pathGlob ? [options.pathGlob] : [])];
    let output;
    try { output = execFileSync('git', args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 }); }
    catch (error) { if (error.status !== 1) throw error; output = ''; }
    return output.split('\n').filter(Boolean).map(line => {
      const m = line.match(/^[a-f0-9]{40}:([^:]+):(\d+):(.*)$/);
      assert.ok(m, line);
      return { path: m[1], line: Number(m[2]), text: m[3].replace(/\r$/, '').slice(0, 2000) };
    // This Git build reports a synthetic final empty line for ^$. Our contract,
    // like src/source-search.ts, searches physical lines, not an extra EOF line.
    }).filter(r => r.line <= (indexedLines[r.path] ?? 0));
  }
  const reports = [];
  let mode = 'valid', servedBytes = 0;
  const server = createServer(async (req, res) => {
    if (req.url === '/snapshot/source.sqlite') {
      const match = /^bytes=(\d+)-(\d+)$/.exec(req.headers.range ?? '');
      if (!match) { res.writeHead(400).end(); return; }
      const start = Number(match[1]), end = Number(match[2]);
      let body = Buffer.from(database.subarray(start, end + 1));
      if (mode === 'corrupt') body[0] ^= 1;
      if (mode === 'whole') { res.writeHead(200, { 'Content-Length': database.length }); res.end(database); return; }
      servedBytes += body.length;
      res.writeHead(206, { 'Content-Range': `bytes ${start}-${end}/${database.length}`, 'Content-Length': body.length }); res.end(body); return;
    }
    if (req.url === '/') { res.writeHead(200, { 'Content-Type': 'text/html' }).end('<!doctype html><title>Source search worker qualification</title>'); return; }
    if (req.url === '/worker.js' || req.url === '/sqlite.wasm') {
      res.writeHead(200, { 'Content-Type': req.url.endsWith('wasm') ? 'application/wasm' : 'text/javascript' }); res.end(await readFile(`dist${req.url}`)); return;
    }
    res.writeHead(404).end();
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`, url = `${base}/snapshot/source.sqlite`;
  try {
    for (const runtime of ['node', 'chromium', 'webkit']) {
      await t.test(runtime, async () => {
        let search, browser, page;
        try {
          let startup;
          if (runtime === 'node') { search = await openSearch(manifest, httpRangeTransport(url), { wasmBinary }); startup = search.stats(); }
          else {
            browser = await ({ chromium, webkit })[runtime].launch({ headless: true });
            page = await browser.newPage(); await page.goto(base);
            await page.evaluate(() => {
              const worker = new Worker('/worker.js', { type: 'module' }), pending = new Map(); let id = 0;
              worker.onmessage = ({ data }) => { const [resolve, reject] = pending.get(data.id); pending.delete(data.id); data.error ? reject(Error(data.error)) : resolve(data.result); };
              window.call = message => new Promise((resolve, reject) => { pending.set(++id, [resolve, reject]); worker.postMessage({ id, ...message }); });
            });
            startup = await page.evaluate(({ manifest, url }) => window.call({ operation: 'open', manifest, url }), { manifest, url });
          }
          reports.push({ runtime, startupIndexBytes: startup.bytes, startupRequests: startup.requests, wasmBytes: wasmBinary.length });
          const execute = options => runtime === 'node' ? search.search(options) : page.evaluate(options => window.call({ operation: 'search', options }), options);
          for (const options of queries) {
            const wanted = expected(options), limit = options.limit ?? 100;
            const actual = await execute(options);
            assert.deepEqual(actual.results.map(({ path, line, text }) => ({ path, line, text })), wanted.slice(0, limit), `${runtime}: ${options.query}`);
            assert.equal(actual.complete, wanted.length <= limit, JSON.stringify(actual));
            assert.equal(actual.commit, manifest.commit);
            if (options.context === 2) {
              const raw = execFileSync('git', ['-C', fixtureRepo, 'show', `${manifest.commit}:${options.pathGlob}`], { encoding: 'utf8' });
              const lines = raw.split('\n'); if (raw.endsWith('\n')) lines.pop();
              for (const result of actual.results) assert.deepEqual(result.context, lines.slice(Math.max(0, result.line - 3), result.line + 2).map(s => s.slice(0, 2000)));
            }
            const full = await execute({ ...options, fullScan: true, maxBytes: 64 * 1024 * 1024, maxFiles: 10000 });
            assert.deepEqual(actual.results, full.results, `${runtime}: same-matcher full scan ${options.query}`);
            assert.equal(actual.complete, full.complete);
            reports.push({ runtime, query: options.query, plan: actual.plan, matches: actual.results.length, complete: actual.complete, bytes: actual.bytes, requests: actual.requests, ms: actual.ms });
          }
          const warm = await execute(queries[0]);
          assert.equal(warm.complete, true); assert.equal(warm.bytes, 0);
          const bounded = await execute({ query: 'unlikelyMissingIdentifierForSearchProof_9a86', fullScan: true, maxFiles: 1 });
          assert.equal(bounded.complete, false); assert.equal(bounded.reason, 'file-budget');
          assert.ok((await execute({ query: 's3Read', pathGlob: 'src/s3-protocol.ts' })).results.every(r => r.contextStart <= r.line));
        } finally { await search?.close(); await browser?.close(); }
      });
    }
    await t.test('range protocol, integrity and download bounds', async () => {
      for (const bad of ['whole', 'corrupt']) {
        mode = bad;
        await assert.rejects(openSearch(manifest, httpRangeTransport(url), { wasmBinary }));
      }
      mode = 'valid';
      const search = await openSearch(manifest, httpRangeTransport(url), { wasmBinary, cacheBytes: 0 });
      try {
        const result = await search.search({ query: '.*', regex: true, maxBytes: 0, maxFiles: 10000, limit: 100 });
        assert.equal(result.complete, false);
        assert.equal(result.reason, 'Search download budget exhausted.');
        assert.equal(result.bytes, 0);
        const recovered = await search.search(queries[0]);
        assert.equal(recovered.complete, true);
      } finally { await search.close(); }
    });
    console.log(JSON.stringify({ corpus: summary, servedBytes, reports }, null, 2));
  } finally { await new Promise(resolve => server.close(resolve)); await rm(run, { recursive: true, force: true }); }
});
