import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { openSearch } from './reader.mjs';
import { isolatedSearch } from './node-client.mjs';
const wasmBinary = await readFile(new URL('node_modules/@journeyapps/wa-sqlite/dist/wa-sqlite-async.wasm', import.meta.url));
const hash = x => createHash('sha256').update(x).digest('hex');
test('actual query worker does not inherit synthetic AWS or sentinel environment', async () => {
  // Separate synthetic host: never read, save or print real credential values.
  execFileSync(process.execPath, ['--input-type=module', '-e', `
    import assert from 'node:assert/strict';
    import { once } from 'node:events';
    import { createSearchWorker } from ${JSON.stringify(new URL('./node-client.mjs', import.meta.url).href)};
    const worker = createSearchWorker();
    try {
      const [message] = await once(worker, 'message');
      assert.deepEqual(message, { operation: 'ready', environmentEmpty: true });
    } finally { await worker.terminate(); }
  `], { env: { AWS_ACCESS_KEY_ID: 'synthetic-nonsecret', AWS_SECRET_ACCESS_KEY: 'synthetic-nonsecret', STATIC_SEARCH_SENTINEL: 'synthetic-nonsecret' }, stdio: 'pipe' });
});
test('open reconciles actual row counts, source bytes and row invariants, under unchanged cap', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'search-invariants-'));
  try {
    const path = join(dir, 'source.sqlite');
    const fixture = mutation => {
      execFileSync('python3', ['-c', `import sqlite3,sys,os
p=sys.argv[1]
if os.path.exists(p): os.unlink(p)
d=sqlite3.connect(p)
d.execute('CREATE TABLE source(id INTEGER PRIMARY KEY,path TEXT,oid TEXT,body TEXT,nonascii INTEGER)')
d.execute('INSERT INTO source VALUES(1,?,?,?,0)', ('one.ts','a'*40,'needle'))
d.executescript(sys.argv[2])
d.commit()`, path, mutation]);
    };
    const open = async (mutation = '', overrides = {}) => {
      fixture(mutation);
      const db = await readFile(path);
      const manifest = { format: 'static-source-sqlite-v1', commit: 'a'.repeat(40), database: 'source.sqlite', bytes: db.length, blockSize: 32768, blocks: Array.from({ length: Math.ceil(db.length / 32768) }, (_, i) => hash(db.subarray(i * 32768, (i + 1) * 32768))), files: 1, sourceBytes: 6, skipped: [], ...overrides };
      let bytes = 0;
      try {
        return await openSearch(manifest, async (start, end) => { bytes += end - start; return new Uint8Array(db.subarray(start, end)); }, { wasmBinary });
      } finally { assert.ok(bytes <= 4 * 1024 * 1024, 'opening cap unchanged'); }
    };
    const valid = await open(); assert.equal((await valid.search({ query: 'needle', fullScan: true })).complete, true); await valid.close();
    for (const overrides of [{ files: 0, sourceBytes: 0 }, { files: 2 }, { sourceBytes: 5 }, { sourceBytes: 7 }]) await assert.rejects(open('', overrides), /coverage|invariants/);
    for (const mutation of ["UPDATE source SET body=x'6e6565646c65'", "UPDATE source SET path='../bad'", "UPDATE source SET oid='bad'", "UPDATE source SET nonascii=1", "UPDATE source SET body=char(0)", "UPDATE source SET body=replace(hex(zeroblob(500001)),'0','x')", "INSERT INTO source SELECT 2,path,oid,body,nonascii FROM source", "DELETE FROM source"]) await assert.rejects(open(mutation), /coverage|invariants/);
    // Real rows over the cap must fail rather than silently expanding opening IO.
    await assert.rejects(open("DELETE FROM source; INSERT INTO source SELECT 1,'large.ts','" + 'a'.repeat(40) + "',replace(hex(zeroblob(500000)),'0','x'),0; INSERT INTO source SELECT 2,'b.ts',oid,body,0 FROM source; INSERT INTO source SELECT 3,'c.ts',oid,body,0 FROM source WHERE id=1; INSERT INTO source SELECT 4,'d.ts',oid,body,0 FROM source WHERE id=1; INSERT INTO source SELECT 5,'e.ts',oid,body,0 FROM source WHERE id=1;", { files: 5, sourceBytes: 5000000 }), /download budget/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
test('Unicode/CRLF/blank/long lines and conservative regex extraction agree with same-matcher full scan', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'search-fixture-'));
  try {
    execFileSync('git', ['init', '-q', dir]);
    await writeFile(join(dir, 'unicode.ts'), 'İstanbul café e\u0301 😀\r\n\r\nalpha|beta\r\n' + 'x'.repeat(50000) + 'needle\n');
    await writeFile(join(dir, 'empty.ts'), '');
    await writeFile(join(dir, 'literal[1].ts'), 'literal wildcard path\n');
    execFileSync('git', ['-C', dir, 'add', '.']);
    execFileSync('git', ['-C', dir, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'fixture']);
    execFileSync('python3', [new URL('./index.py', import.meta.url).pathname, '--repo', dir, '--output', join(dir, 'index')]);
    const manifest = JSON.parse(await readFile(join(dir, 'index/manifest.json'))), db = await readFile(join(dir, 'index/source.sqlite'));
    const transport = async (start, end) => new Uint8Array(db.subarray(start, end));
    const search = await openSearch(manifest, transport, { wasmBinary });
    try {
      for (const options of [{ query: 'İ', ignoreCase: true }, { query: 'café' }, { query: 'e\u0301' }, { query: '😀' }, { query: '(?i)ALPHA', regex: true }, { query: 'alpha|', regex: true }, { query: '^$', regex: true }, { query: 'needle' }, { query: 'literal', pathGlob: 'literal[[]1].ts' }]) {
        const actual = await search.search(options), full = await search.search({ ...options, fullScan: true });
        assert.deepEqual(actual.results, full.results); assert.equal(actual.complete, full.complete);
        assert.ok(actual.results.length, JSON.stringify(options));
        assert.ok(actual.results.every(r => r.text.length <= 2000 && !r.text.endsWith('\r')));
      }
      const blank = await search.search({ query: '^$', regex: true });
      assert.equal(blank.results[0].line, 2);
      await assert.rejects(search.search({ query: 'x', limit: 101 }));
      await assert.rejects(openSearch({ ...manifest, files: -1 }, transport, { wasmBinary }));
      await assert.rejects(openSearch(manifest, transport, { wasmBinary, cacheBytes: Infinity }));
      await assert.rejects(openSearch(manifest, transport, { wasmBinary, expected: { repository: 'fixture', commit: '0'.repeat(40), database: 'source.sqlite', bytes: manifest.bytes, manifestDigest: hash(JSON.stringify(manifest)) } }));
      const a = search.search({ query: 'needle' }), b = search.search({ query: 'needle' });
      await assert.rejects(search.search({ query: 'needle' }), /busy/); await Promise.all([a, b]);
    } finally { await search.close(); }
    await assert.rejects(search.search({ query: 'x' }), /closed/);
    const controller = new AbortController();
    const pending = isolatedSearch(manifest, async (_, __, signal) => new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(Error('cancelled')), { once: true })), { query: 'needle' }, { wasmBinary, signal: controller.signal });
    setTimeout(() => controller.abort(), 50); await assert.rejects(pending, /cancelled/);
    const result = await isolatedSearch(manifest, transport, { query: 'needle' }, { wasmBinary });
    assert.equal(result.complete, true); assert.equal(result.results.length, 1);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
