import { test, expect } from '@playwright/test';
import { build } from 'esbuild';
import { createServer, type Server } from 'node:http';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, extname } from 'node:path';
import { buildSourceSearchWorker } from '../../scripts/build-source-search-worker.mjs';
import { gitObject, gitTreeEntries, type ScratchEntry } from '../../src/scratch';
import { sourceLimits } from '../../src/source-limits';

let server: Server, url: string;

test.beforeAll(async ({}, info) => {
  const root = resolve('test-results/source-search-fixture', info.project.name);

  await mkdir(root, { recursive: true });
  const worker = await buildSourceSearchWorker(root);

  await build({ entryPoints: ['tests/fixtures/source-search-client.ts'], outfile: `${root}/client.js`, bundle: true, format: 'esm', platform: 'browser', define: worker.define });
  await writeFile(`${root}/index.html`, '<!doctype html><meta name="viewport" content="width=device-width"><script type="module" src="./client.js"></script>');
  server = createServer(async (request, response) => {
    const file = resolve(root, new URL(request.url!, 'http://localhost').pathname.slice(1) || 'index.html');

    if (!file.startsWith(root + '/')) { response.writeHead(404).end();

      return; }

    try { response.setHeader('Content-Type', extname(file) === '.js' ? 'text/javascript' : 'text/html'); response.end(await readFile(file)); }
    catch { response.writeHead(404).end(); }
  });
  await new Promise<void>(ok => server.listen(0, '127.0.0.1', ok)); url = `http://127.0.0.1:${(server.address() as any).port}/`;
});
test.afterAll(async () => { server?.closeAllConnections();

  if (server) await new Promise<void>(ok => server.close(() => ok())); });

test('browser worker restores source after reload, fetches only changed blobs and enforces current access', async ({ page }) => {
  const id = crypto.randomUUID(), calls: string[] = [], blobs = new Map<string, string>();
  let advanced = false, authorized = true;

  const file = (name: string, text: string): ScratchEntry => { const oid = gitObject('blob', text);

    blobs.set(oid, text);

    return { name, oid, mode: '100644', type: 'blob', size: Buffer.byteLength(text) }; };

  const stable = [file('stable.ts', 'export const stable = "needle";')], stableOid = gitTreeEntries(stable);
  const old = [file('README.md', 'old\r\nNeedle 🌴\nlast'), { name: 'src', mode: '40000', type: 'tree', oid: stableOid } as ScratchEntry];
  const next = [file('README.md', 'new\nNeedle updated'), old[1]];
  const oldOid = gitTreeEntries(old), nextOid = gitTreeEntries(next);
  const manifest = file('manifest.json', JSON.stringify({ schema_version: 1, workspace: 'workspace', observed_at: new Date().toISOString(), repositories: [{ path: 'app', branch: 'refs/heads/feature', publication: 'unverified', remotes: [{ name: 'origin', url: 'https://github.com/owner/app.git' }] }] }));

  await page.exposeFunction('sourceHost', async (request: any) => {
    calls.push(request.operation);

    if (request.operation === 'connections') return authorized ? [{ id, user: { id: 42 }, installation: { id: 2 } }] : [];

    if (request.operation === 'repositories') return ['owner/storage', 'owner/app'].map(full_name => ({ full_name }));

    if (request.operation === 'gitRefs') return [{ ref: 'refs/documents/workspace', object: { sha: '3'.repeat(40) } }];

    if (request.operation === 'gitCommit') return { sha: request.oid, tree: { sha: '4'.repeat(40) } };

    if (request.operation === 'gitTree') return { sha: request.oid, truncated: false, tree: [{ path: 'documents/workspace/manifest.json', mode: '100644', type: 'blob', sha: manifest.oid, size: manifest.size }] };

    if (request.operation === 'agentGraphql') return { data: { repository: { object: { oid: (advanced ? 'b' : 'a').repeat(40), tree: { oid: advanced ? nextOid : oldOid } } } } };

    if (request.operation === 'agentTree') return request.oid === stableOid ? stable : request.oid === nextOid ? next : old;

    if (request.operation === 'gitBlob' || request.operation === 'agentBlob') { const text = blobs.get(request.oid)!;

      return { sha: request.oid, size: Buffer.byteLength(text), encoding: 'base64', content: Buffer.from(text).toString('base64') }; }

    throw Error(`Unexpected ${request.operation}`);
  });
  await page.goto(url); await page.waitForFunction(() => !!window.sourceExperiment);
  const size = await page.evaluate(() => window.sourceExperiment.files({ operation: 'size', source: 'github:app' }));

  expect(size).toMatchObject({ mode: 'full', hydrated: false, coverage: { complete: true } });
  expect(size.directoryBytes).toMatchObject({ '': old[0].size! + stable[0].size!, src: stable[0].size });
  expect(calls.filter(call => call === 'agentBlob')).toHaveLength(0);
  expect(await page.evaluate(() => window.sourceExperiment.preload())).toEqual([expect.objectContaining({ hydrated: true, loaded: 2 })]);
  expect(calls.filter(call => call === 'agentBlob')).toHaveLength(2);
  expect(calls.filter(call => call === 'agentTree')).toHaveLength(2);
  await page.reload(); await page.waitForFunction(() => !!window.sourceExperiment);
  const search = await page.evaluate(() => window.sourceExperiment.files({ operation: 'search', source: 'github:app', query: '^needle', regex: true }));

  expect(search).toMatchObject({ commit: 'a'.repeat(40), matches: [{ path: 'README.md', line: 2, text: 'Needle 🌴' }], coverage: { complete: true } });
  expect(calls.filter(call => call === 'agentBlob')).toHaveLength(2);
  expect(calls.filter(call => call === 'agentTree')).toHaveLength(2);
  advanced = true;
  // The open invocation remains pinned despite branch movement.
  expect(await page.evaluate(() => window.sourceExperiment.files({ operation: 'read', source: 'github:app', path: 'README.md' }))).toMatchObject({ content: 'old\r\nNeedle 🌴\nlast', commit: 'a'.repeat(40) });
  await page.evaluate(() => window.sourceExperiment.reopen());
  expect(await page.evaluate(() => window.sourceExperiment.preload())).toEqual([expect.objectContaining({ hydrated: true })]);
  expect(calls.filter(call => call === 'agentBlob')).toHaveLength(3);
  expect(calls.filter(call => call === 'agentTree')).toHaveLength(3);
  authorized = false;
  const denied = await page.evaluate(async () => { try { await window.sourceExperiment.files({ operation: 'read', source: 'github:app', path: 'README.md' });

      return 'unexpected'; } catch (error) { return String(error); } });

  expect(denied).toContain('authorization changed');
});

test('mobile-compatible worker bounds residency, restores evicted files, and recovers from cancellation', async ({ page }) => {
  await page.goto(url); await page.waitForFunction(() => !!window.sourceExperiment);
  const inputs = Array.from({ length: 48 }, (_, index) => { const text = `file ${index}\nneedle 🌴\n` + 'x'.repeat(256 * 1024);

    return { text, oid: gitObject('blob', text) }; });
  const elapsed = Date.now();

  for (const input of inputs) await page.evaluate(async ({ text, oid }) => { await window.sourceExperiment.request({ operation: 'put', partition: 'bounded-fixture', oid, bytes: new TextEncoder().encode(text) }); }, input);
  const status = await page.evaluate(() => window.sourceExperiment.request({ operation: 'status' }));

  expect(status.residentBytes).toBeLessThanOrEqual(sourceLimits.residentBytes);
  expect(status.residentObjects).toBeLessThan(inputs.length);
  const first = inputs[0];
  const found = await page.evaluate(async ({ text, oid }) => window.sourceExperiment.request({ operation: 'search', partition: 'bounded-fixture', oid, size: new TextEncoder().encode(text).length, pattern: { query: '^needle', regex: true, ignoreCase: false, limit: 10 } }), first);

  expect(found).toMatchObject({ tier: 'disk', matches: [{ line: 2, text: 'needle 🌴' }], truncated: false });
  expect(await page.evaluate(() => window.sourceExperiment.cancel())).toContain('cancelled');
  expect(await page.evaluate(() => window.sourceExperiment.request({ operation: 'status' }))).toMatchObject({ residentObjects: 0 });
  const restored = await page.evaluate(async ({ text, oid }) => window.sourceExperiment.request({ operation: 'read', partition: 'bounded-fixture', oid, size: new TextEncoder().encode(text).length }), first);

  expect(restored.tier).toBe('disk');
  expect(restored.text).toBe(first.text);
  console.log(`Bounded source fixture: ${inputs.length} blobs, ${Math.round(inputs.reduce((sum, input) => sum + Buffer.byteLength(input.text), 0) / 1024)} KiB, ${Date.now() - elapsed} ms including persistence/search/cancellation/restore.`);
});
