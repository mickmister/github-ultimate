import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, readdir } from 'node:fs/promises';
import { chromium, webkit } from '@playwright/test';

test('hashed worker/WASM deploy beneath preview and instance subpaths with CSP/MIME', async () => {
  const root = new URL('./output/packaging/', import.meta.url), names = await readdir(root);
  const worker = names.find(n => /^index-search-.*\.js$/.test(n));
  const bases = ['/github-ultimate/previews/qualification/pi-web/', '/instances/qualification/pi-web/'];
  const fetched = [];
  const server = createServer(async (req, res) => {
    const base = bases.find(base => req.url.startsWith(base));
    if (!base) return res.writeHead(404).end();
    const name = req.url.slice(base.length);
    if (!name) return res.writeHead(200, { 'Content-Type': 'text/html', 'Content-Security-Policy': "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; connect-src 'self'" }).end('<!doctype html><title>Packaging qualification</title>');
    if (names.includes(name)) {
      fetched.push(req.url);
      res.writeHead(200, { 'Content-Type': name.endsWith('.wasm') ? 'application/wasm' : 'text/javascript' }); res.end(await readFile(new URL(name, root))); return;
    }
    res.writeHead(404).end();
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  try {
    for (const engine of [chromium, webkit]) {
      const browser = await engine.launch();
      try {
        for (const base of bases) {
          const page = await browser.newPage(); await page.goto(origin + base);
          // Strict valid tiny manifest; the mock HTTP range fails only AFTER WASM
          // initialization. Error response proves packaged module executed.
          const result = await page.evaluate(({ worker }) => new Promise(resolve => {
            const w = new Worker(new URL(worker, location.href), { type: 'module' });
            const timer = setTimeout(() => { w.terminate(); resolve('timeout'); }, 10000);
            w.onerror = () => { clearTimeout(timer); w.terminate(); resolve('worker-error'); };
            w.onmessage = ({ data }) => { clearTimeout(timer); w.terminate(); resolve(data.error ?? 'unexpected-success'); };
            w.postMessage({ id: 1, operation: 'open', url: new URL('unavailable-db', location.href).href, manifest: { format: 'static-source-sqlite-v1', commit: 'a'.repeat(40), database: 'source.sqlite', bytes: 4096, blockSize: 32768, blocks: ['0'.repeat(64)], files: 0, sourceBytes: 0, skipped: [] } });
          }), { worker });
          assert.match(result, /HTTP 206/);
          assert.ok(fetched.some(path => path.startsWith(base) && path.endsWith('.wasm')));
          await page.close();
        }
      } finally { await browser.close(); }
    }
  } finally { await new Promise(resolve => server.close(resolve)); }
});
