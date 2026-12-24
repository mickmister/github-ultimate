import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { openSearch } from './reader.mjs';
import { isolatedSearch } from './node-client.mjs';
import { aggregateSearch } from './source-only.mjs';

const wasmBinary = await readFile(new URL('node_modules/@journeyapps/wa-sqlite/dist/wa-sqlite-async.wasm', import.meta.url));
const hash = x => createHash('sha256').update(x).digest('hex');
const indexer = new URL('./index.py', import.meta.url).pathname;

test('actual query worker has empty environment', () => {
  execFileSync(process.execPath, ['--input-type=module', '-e', `
    import assert from 'node:assert/strict';
    import { once } from 'node:events';
    import { createSearchWorker } from ${JSON.stringify(new URL('./node-client.mjs', import.meta.url).href)};
    const worker = createSearchWorker();
    try { const [message] = await once(worker, 'message'); assert.deepEqual(message, { operation: 'ready', environmentEmpty: true }); }
    finally { await worker.terminate(); }
  `], { env: { AWS_ACCESS_KEY_ID: 'synthetic-nonsecret', AWS_SECRET_ACCESS_KEY: 'synthetic-nonsecret', STATIC_SEARCH_SENTINEL: 'synthetic-nonsecret' }, stdio: 'pipe' });
});

async function fixture(callback) {
  const dir = await mkdtemp(join(tmpdir(), 'search-fixture-'));

  try {
    execFileSync('git', ['init', '-q', dir]);
    await writeFile(join(dir, 'unicode.ts'), 'İstanbul café e\u0301 😀\r\n\r\nalpha|beta\r\n' + 'x'.repeat(50000) + 'needle\n');
    await writeFile(join(dir, 'empty.ts'), '');
    await writeFile(join(dir, 'literal[1].ts'), 'literal wildcard path\n');
    execFileSync('git', ['-C', dir, 'add', '.']);
    execFileSync('git', ['-C', dir, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'fixture']);
    execFileSync('python3', [indexer, '--repo', dir, '--output', join(dir, 'index')]);
    const raw = new Uint8Array(await readFile(join(dir, 'index/manifest.json'))), manifest = JSON.parse(Buffer.from(raw));
    const expected = JSON.parse(await readFile(join(dir, 'index/authority.json')));
    const db = await readFile(join(dir, 'index/source.sqlite'));

    await callback({ dir, raw, manifest, expected, db, transport: async (start, end) => new Uint8Array(db.subarray(start, end)), authority: { expected, manifestBytes: raw, wasmBinary } });
  } finally { await rm(dir, { recursive: true, force: true }); }
}

test('offline validation catches malformed publication with recomputed hashes, including missing postings', async () => fixture(async ({ dir, db, manifest }) => {
  const path = join(dir, 'index/source.sqlite');
  const validate = () => execFileSync('python3', [indexer, '--repo', dir, '--output', join(dir, 'index'), '--validate-only'], { stdio: 'pipe' });

  const rehash = async overrides => {
    const data = await readFile(path);

    await writeFile(join(dir, 'index/manifest.json'), JSON.stringify({ ...manifest, bytes: data.length, blocks: Array.from({ length: Math.ceil(data.length / 32768) }, (_, i) => hash(data.subarray(i * 32768, (i + 1) * 32768))), ...overrides }));
  };

  validate();

  for (const overrides of [{ files: 0, sourceBytes: 0 }, { files: 2 }, { sourceBytes: 5 }, { sourceBytes: manifest.sourceBytes + 1 }, { skipped: [{ path: 'invented.ts', reason: 'over-1MB' }] }]) {
    await rehash(overrides); assert.throws(validate);
  }

  for (const sql of ["UPDATE source SET body=x'6e6565646c65'", "UPDATE source SET path='../bad' WHERE id=1", "UPDATE source SET oid='bad'", "UPDATE source SET nonascii=1-nonascii", "UPDATE source SET body=char(0)", "UPDATE source SET body=replace(hex(zeroblob(500001)),'0','x')", 'DELETE FROM source', "INSERT INTO search(search) VALUES('delete-all')"]) {
    await writeFile(path, db);
    execFileSync('python3', ['-c', 'import sqlite3,sys; d=sqlite3.connect(sys.argv[1]); d.executescript(sys.argv[2]); d.commit()', path, sql]);
    await rehash({}); assert.throws(validate, sql);
  }
}));
test('lazy authority, consumed rows, Unicode/CRLF/blank/long/path, recovery and cancellation', async () => fixture(async ({ manifest, transport, authority, db, dir }) => {
  await assert.rejects(openSearch(manifest, transport, { wasmBinary }), /authority/);
  await assert.rejects(openSearch(manifest, transport, { ...authority, expected: { ...authority.expected, repository: '' } }), /identity/);
  await assert.rejects(openSearch(manifest, transport, { ...authority, manifestBytes: new Uint8Array([123, 125]) }), /identity/);
  await assert.rejects(openSearch({ ...manifest, files: -1 }, transport, authority));
  await assert.rejects(openSearch(manifest, transport, { ...authority, cacheBytes: Infinity }));
  const search = await openSearch(manifest, transport, authority);

  try {
    assert.ok(search.stats().bytes <= 128 * 1024);

    for (const options of [{ query: 'İ', ignoreCase: true }, { query: 'café' }, { query: 'e\u0301' }, { query: '😀' }, { query: '(?i)ALPHA', regex: true }, { query: 'alpha|', regex: true }, { query: '^$', regex: true }, { query: 'needle' }, { query: 'literal', pathGlob: 'literal[[]1].ts' }]) {
      const actual = await search.search(options), full = await search.search({ ...options, fullScan: true });

      assert.deepEqual(actual.results, full.results); assert.equal(actual.complete, full.complete);
      assert.ok(actual.results.length, JSON.stringify(options));
      assert.ok(actual.results.every(r => r.text.length <= 2000 && !r.text.endsWith('\r')));
    }

    assert.equal((await search.search({ query: '^$', regex: true })).results[0].line, 2);
    await assert.rejects(search.search({ query: 'x', limit: 101 }));
    const a = search.search({ query: 'needle' }), b = search.search({ query: 'needle' });

    await assert.rejects(search.search({ query: 'needle' }), /busy/); await Promise.all([a, b]);
  } finally { await search.close(); }

  await assert.rejects(search.search({ query: 'x' }), /closed/);
  // Explicit fixture mode permits runtime row fault injection, never S3 authority.
  const corrupt = Buffer.from(db);
  const at = corrupt.indexOf(Buffer.from('İstanbul'));

  assert.ok(at >= 0);
  corrupt[at] = 0;
  const changed = { ...manifest, blocks: Array.from({ length: Math.ceil(corrupt.length / 32768) }, (_, i) => hash(corrupt.subarray(i * 32768, (i + 1) * 32768))) };
  const damaged = await openSearch(changed, async (s, e) => new Uint8Array(corrupt.subarray(s, e)), { wasmBinary, untrustedFixture: true });

  try { assert.equal((await damaged.search({ query: 'needle', fullScan: true })).complete, false); } finally { await damaged.close(); }

  const controller = new AbortController();
  const pending = isolatedSearch(manifest, async (_, __, signal) => new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(Error('cancelled')), { once: true })), { query: 'needle' }, { ...authority, signal: controller.signal });

  setTimeout(() => controller.abort(), 50); await assert.rejects(pending, /cancelled/);
  const result = await isolatedSearch(manifest, transport, { query: 'needle' }, { ...authority, repeats: 3, rangeBytes: 262144 });

  assert.equal(result.complete, true); assert.equal(result.results.length, 1);
  assert.equal(result.measurement.warm.length, 3);
  assert.ok(result.measurement.coldCompletionMs > 0);
  const aggregate = await readFile(join(dir, 'index/source-only.json'));
  const control = await aggregateSearch(aggregate, { query: 'needle' });

  assert.deepEqual(control.results, result.results);
  // Coalescing retains budgets and recovery.
  const large = await openSearch(manifest, transport, { ...authority, rangeBytes: 262144, cacheBytes: 0 });

  try {
    const bounded = await large.search({ query: 'needle', maxBytes: 0 });

    assert.equal(bounded.complete, false);
    assert.equal((await large.search({ query: 'needle' })).complete, true);
  } finally { await large.close(); }

  await assert.rejects(openSearch(manifest, transport, { ...authority, rangeBytes: 524288 }));
}));
