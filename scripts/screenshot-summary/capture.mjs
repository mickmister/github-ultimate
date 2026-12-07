// No storage credentials in this process or any browser descendant.
import { createServer } from 'node:http';
import { readFile, realpath, stat, writeFile } from 'node:fs/promises';
import { resolve, sep, extname, join } from 'node:path';
import { run } from '../storybook-capture/capture.mjs';
const [book, output, identityPath] = process.argv.slice(2);
const selections = JSON.parse(await readFile(new URL('./selections.json', import.meta.url)));
if (!selections[book]) throw Error('Unknown Storybook');
const root = await realpath(selections[book].directory);
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png' };
const server = createServer(async (req, res) => {
  try {
    let file = await realpath(resolve(root, '.' + decodeURIComponent(new URL(req.url, 'http://localhost').pathname)));
    if (file !== root && !file.startsWith(root + sep)) throw Error('Outside static build');
    if ((await stat(file)).isDirectory()) file = join(file, 'index.html');
    res.writeHead(200, { 'Content-Type': types[extname(file)] ?? 'application/octet-stream' }).end(await readFile(file));
  } catch { res.writeHead(404).end(); }
});
await new Promise(done => server.listen(0, '127.0.0.1', done));
try {
  const identity = JSON.parse(await readFile(identityPath, 'utf8'));
  const config = { baseUrl: `http://127.0.0.1:${server.address().port}/`, selection: { ids: selections[book].stories }, sizes: ['phone', 'desktop'], orientations: ['portrait'], themes: ['light', 'dark'], maxCaptures: 16, outputDir: output, sourceRevision: identity.source, buildIdentity: `${identity.source}/${identity.runId}/${identity.attempt}/${book}`, renderer: selections[book].renderer, executablePath: process.env.CAPTURE_BROWSER };
  try { const manifest = await run(config); if (manifest.status !== 'complete') process.exitCode = 1; }
  catch {
    // Startup failures also yield an honest report; no image or success invented.
    const { mkdir } = await import('node:fs/promises'); await mkdir(output, { recursive: true });
    try { await writeFile(join(output, 'manifest.json'), JSON.stringify({ schemaVersion: 1, status: 'failed', publication: 'local-only', metadata: { sourceRevision: identity.source, generatedAt: new Date().toISOString() }, captures: [] }), { flag: 'wx' }); await writeFile(join(output, 'catalog.md'), '# Capture failed\n\nCapture failed before any verified images were available.\n', { flag: 'wx' }); } catch { /* Existing partial evidence is never overwritten. */ }
    process.exitCode = 1;
  }
} finally { await new Promise(done => server.close(done)); }
