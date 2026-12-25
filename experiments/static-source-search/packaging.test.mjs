import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, readdir, writeFile, mkdtemp, mkdir, rm } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { build } from 'esbuild';
import { chromium, webkit } from '@playwright/test';
import { bundleLicenses } from '../../scripts/bundle-licenses.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');

test('CURRENT fresh hashed worker/WASM: authority, preview/instance CSP/MIME, preserved blob worker/licenses', { timeout: 120000 }, async () => {
  // Owned fresh directory; never read or delete retained output/packaging or dist.
  const scratch = await mkdtemp(join(tmpdir(), 'task-3vt-packaging-'));
  let server;

  try {
    const root = join(scratch, 'assets');

    await mkdir(root);
    const packageRoot = new URL('./node_modules/@journeyapps/wa-sqlite/', import.meta.url);
    const wasm = await readFile(new URL('dist/wa-sqlite-async.wasm', packageRoot));
    const wasmName = `index-sqlite-${hash(wasm).slice(0, 16)}.wasm`;

    await writeFile(join(root, wasmName), wasm);
    const bundled = await build({ entryPoints: [new URL('./worker.mjs', import.meta.url).pathname], outdir: root, entryNames: 'index-search-[hash]', bundle: true, format: 'esm', platform: 'browser', target: ['chrome120', 'safari16.4'], minify: true, metafile: true,
      plugins: [{ name: 'paired-wasm', setup(builder) { builder.onLoad({ filter: /reader\.mjs$/ }, async args => ({ contents: (await readFile(args.path, 'utf8')).replace("new URL('./sqlite.wasm', import.meta.url)", `new URL('./${wasmName}', import.meta.url)`), loader: 'js' })); } }] });
    // Preserve the existing blob worker as a separate asset, not a replacement.
    const previous = await build({ entryPoints: [new URL('../../hosted/source-search-worker.ts', import.meta.url).pathname], outdir: root, entryNames: 'source-search-worker-[hash]', bundle: true, format: 'esm', platform: 'browser', target: ['chrome120', 'safari16.4'], minify: true, metafile: true, nodePaths: [new URL('./node_modules', import.meta.url).pathname] });
    let notices = await bundleLicenses({ inputs: { ...bundled.metafile.inputs, ...previous.metafile.inputs } });

    for (const name of await readdir(packageRoot)) if (/^(LICENSE|NOTICE|COPYING)/i.test(name)) notices += `\nWASM distribution ${name}\n` + await readFile(new URL(name, packageRoot), 'utf8');
    assert.match(notices, /WASM distribution/);
    assert.match(notices, /SQLite/i);
    await writeFile(join(root, 'THIRD_PARTY_LICENSES.txt'), notices);
    const names = await readdir(root), worker = names.find(n => /^index-search-.*\.js$/.test(n));

    assert.ok(worker); assert.ok(names.some(n => /^source-search-worker-.*\.js$/.test(n)));
    assert.equal(hash(await readFile(join(root, wasmName))), hash(wasm));

    const fixture = join(scratch, 'repo');

    await mkdir(fixture);
    execFileSync('git', ['init', '-q', fixture]);
    await writeFile(join(fixture, 'one.ts'), 'packagedAuthorityNeedle\n');
    execFileSync('git', ['-C', fixture, 'add', '.']);
    execFileSync('git', ['-C', fixture, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'packaging fixture']);
    const index = join(scratch, 'index');

    execFileSync('python3', [new URL('./index.py', import.meta.url).pathname, '--repo', fixture, '--output', index]);
    const raw = new Uint8Array(await readFile(join(index, 'manifest.json'))), manifest = JSON.parse(Buffer.from(raw));
    // Independently selected authority from our own validated local build, not HTTP.
    const expected = JSON.parse(await readFile(join(index, 'authority.json')));
    const database = await readFile(join(index, 'source.sqlite'));
    const bases = ['/github-ultimate/previews/qualification/pi-web/', '/instances/qualification/pi-web/'];
    const fetched = [];

    server = createServer(async (req, res) => {
      const base = bases.find(base => req.url.startsWith(base));

      if (!base) return res.writeHead(404).end();

      const name = req.url.slice(base.length);

      if (!name) return res.writeHead(200, { 'Content-Type': 'text/html', 'Content-Security-Policy': "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; connect-src 'self'" }).end('<!doctype html><title>Packaging qualification</title>');

      fetched.push(req.url);

      if (name === 'source.sqlite') {
        const match = /^bytes=(\d+)-(\d+)$/.exec(req.headers.range ?? '');

        if (!match) return res.writeHead(400).end();

        const start = Number(match[1]), end = Number(match[2]);

        if (start < 0 || end >= database.length || end < start) return res.writeHead(416).end();

        return res.writeHead(206, { 'Content-Range': `bytes ${start}-${end}/${database.length}`, 'Content-Length': end - start + 1 }).end(database.subarray(start, end + 1));
      }

      if (names.includes(name)) return res.writeHead(200, { 'Content-Type': name.endsWith('.wasm') ? 'application/wasm' : 'text/javascript' }).end(await readFile(join(root, name)));

      res.writeHead(404).end();
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const origin = `http://127.0.0.1:${server.address().port}`;

    for (const engine of [chromium, webkit]) {
      const browser = await engine.launch();

      try {
        for (const base of bases) {
          const page = await browser.newPage();

          await page.goto(origin + base);
          await page.evaluate(worker => {
            const w = new Worker(new URL(worker, location.href), { type: 'module' });
            let id = 0; const pending = new Map();

            w.onmessage = ({ data }) => { const p = pending.get(data.id);

              if (!p) return;

              clearTimeout(p.timer); pending.delete(data.id); p.resolve(data); };

            window.call = message => new Promise((resolve, reject) => { const next = ++id;

              pending.set(next, { resolve, timer: setTimeout(() => reject(Error('Worker timeout')), 10000) }); w.postMessage({ id: next, ...message }); });
            window.stopWorker = () => w.terminate();
          }, worker);
          const before = fetched.length;
          const denied = await page.evaluate(({ manifest }) => window.call({ operation: 'open', manifest, url: new URL('source.sqlite', location.href).href }), { manifest });

          assert.match(denied.error, /authority required/);
          assert.ok(!fetched.slice(before).some(path => path.endsWith('.wasm') || path.endsWith('source.sqlite')), 'missing authority must reject before WASM or transport');
          const validStart = fetched.length;
          const opened = await page.evaluate(({ manifest, expected, raw }) => window.call({ operation: 'open', manifest, expected, manifestBytes: raw, url: new URL('source.sqlite', location.href).href }), { manifest, expected, raw });

          assert.equal(opened.error, undefined, JSON.stringify(opened)); assert.ok(opened.result.bytes > 0);
          assert.ok(fetched.slice(validStart).includes(base + wasmName), 'matching hashed WASM resolved under this subpath');
          assert.ok(fetched.slice(validStart).includes(base + 'source.sqlite'));
          const result = await page.evaluate(() => window.call({ operation: 'search', options: { query: 'packagedAuthorityNeedle' } }));

          assert.equal(result.result.complete, true); assert.equal(result.result.results.length, 1);
          assert.equal(result.result.results[0].path, 'one.ts');
          await page.evaluate(() => window.call({ operation: 'close' }));
          await page.evaluate(() => window.stopWorker()); await page.close();
        }
      } finally { await browser.close(); }
    }

    console.log(JSON.stringify({ freshCurrentBuild: true, worker, wasm: wasmName, oldWorkerPreserved: true, licenses: true, runtimes: ['chromium', 'webkit'], bases }));
  } finally {
    if (server?.listening) await new Promise(resolve => server.close(resolve));

    await rm(scratch, { recursive: true, force: true });
  }
});
