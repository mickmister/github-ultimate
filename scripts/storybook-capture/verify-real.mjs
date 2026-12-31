// Bounded real-story smoke check; build Storybook first, no app/runtime service.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, realpath, stat, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { resolve, sep, extname, join } from 'node:path';
import { spawn } from 'node:child_process';

const root = await realpath(process.env.CAPTURE_STORYBOOK_DIR ?? 'storybook-static');
const scratch = await mkdtemp(join(process.env.HOME, 'storybook-real-'));
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const requests = [];
const server = createServer(async (req, res) => {
  const u = new URL(req.url, 'http://localhost');

  requests.push(u.pathname + u.search);

  try {
    let file = await realpath(resolve(root, '.' + decodeURIComponent(u.pathname)));

    if (file !== root && !file.startsWith(root + sep)) throw Error('Outside build');

    if ((await stat(file)).isDirectory()) file = join(file, 'index.html');

    res.writeHead(200, { 'Content-Type': types[extname(file)] ?? 'application/octet-stream' }).end(await readFile(file));
  } catch { res.writeHead(404).end(); }
});

await new Promise(done => server.listen(0, '127.0.0.1', done));

try {
  const config = { baseUrl: `http://127.0.0.1:${server.address().port}/`, selection: { ids: ['corner-cases--minimal-form'] }, sizes: ['phone', 'tablet'], orientations: ['portrait'], themes: ['light', 'dark'], outputDir: join(scratch, 'capture'), sourceRevision: process.env.CAPTURE_SOURCE_REVISION ?? 'unspecified-local-source', buildIdentity: 'local root Storybook production build', renderer: '@storybook/html-vite', executablePath: process.env.CAPTURE_BROWSER };

  await writeFile(join(scratch, 'config.json'), JSON.stringify(config));
  const code = await new Promise((done, reject) => {
    const child = spawn(process.execPath, ['scripts/storybook-capture/capture.mjs', 'capture', join(scratch, 'config.json')], { stdio: 'inherit' });

    child.on('error', reject); child.on('exit', done);
  });
  const manifest = JSON.parse(await readFile(join(config.outputDir, 'manifest.json'), 'utf8'));

  assert.equal(code, 0, JSON.stringify(manifest.captures));
  assert.equal(manifest.status, 'complete'); assert.equal(manifest.captures.length, 4);
  assert.equal(requests.filter(p => p.startsWith('/iframe.html?')).length, 4);
  assert(!requests.some(p => p.startsWith('/?path=') || p.startsWith('/api/')));
  for (const capture of manifest.captures) assert((await stat(join(config.outputDir, capture.file))).size > 100);
  const report = await readFile(join(config.outputDir, 'catalog.md'), 'utf8');

  assert(report.includes('Direct canvas')); assert(report.includes('390×844')); assert(report.includes('768×1024'));
  console.log('Verified four real existing-story captures, direct canvas links, dimensions and PNGs; no manager/API requests. Remote publication not attempted.');
} finally { await new Promise(done => server.close(done)); await rm(scratch, { recursive: true, force: true }); }
