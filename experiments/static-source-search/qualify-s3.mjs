// Run only as a trusted Varlock child; prints measurements/immutable keys only.
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { localS3 } from './local-s3.mjs';
import { openSearch } from './reader.mjs';
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const directory = await mkdtemp(join(tmpdir(), 'source-s3-'));
try {
  const commit = 'a2829c177b4bc883ecce9d5ebbaefda5ddc52b73';
  execFileSync('python3', [new URL('./index.py', import.meta.url).pathname, '--repo', new URL('../../', import.meta.url).pathname, '--revision', commit, '--output', join(directory, 'index')]);
  const raw = await readFile(join(directory, 'index/manifest.json')), manifest = JSON.parse(raw), db = await readFile(join(directory, 'index/source.sqlite'));
  const manifestDigest = digest(raw), dbDigest = digest(db);
  const root = `static-source-search/task-3vt.52.4/${commit}/${dbDigest}/`;
  const descriptor = { repository: 'github-ultimate', commit, manifestDigest, manifestBytes: raw.length, databaseKey: root + 'source.sqlite', manifestKey: root + manifestDigest + '.json', bytes: db.length };
  const host = localS3(), statuses = [];
  statuses.push(await host.create(descriptor.databaseKey, db)); statuses.push(await host.create(descriptor.manifestKey, raw));
  const transport = host.pin(descriptor);
  if (digest(await transport.manifest()) !== manifestDigest) throw Error('Manifest integrity mismatch.');
  if (digest(await transport.readRange(0, 32768)) !== manifest.blocks[0]) throw Error('Block integrity mismatch.');
  console.log(JSON.stringify({ publication: 'create-only and manifest/block readback verified', descriptor, statuses, sourceBytes: manifest.sourceBytes, files: manifest.files }));
  const wasmBinary = await readFile(new URL('node_modules/@journeyapps/wa-sqlite/dist/wa-sqlite-async.wasm', import.meta.url));
  // Memory gate is known failed: one diagnostic cold/warm sequence only, NOT
  // five-trial performance qualification or a speedup claim.
  const signal = AbortSignal.timeout(30000), started = performance.now(), rss = process.memoryUsage().rss;
  const search = await openSearch(manifest, transport.readRange, { wasmBinary, signal, manifestBytes: raw, expected: { ...descriptor, database: 'source.sqlite' } });
  try {
    console.log(JSON.stringify({ startupMs: performance.now() - started, wasmBytes: wasmBinary.length, manifestBytes: raw.length, stats: search.stats() }));
    for (const query of ['Source blob integrity mismatch.', 'Source blob integrity mismatch.']) {
      const result = await search.search({ query, signal });
      console.log(JSON.stringify({ case: 'rare-cold-then-warm', complete: result.complete, reason: result.reason, matches: result.results.length, bytes: result.bytes, requests: result.requests, ms: result.ms, serializedBase64Bytes: Math.ceil(result.bytes / 3) * 4, rssDelta: process.memoryUsage().rss - rss, stats: search.stats() }));
    }
  } finally { await search.close(); }
} catch (error) {
  // Only our own fixed messages or HTTP status escape, never raw signing/provider errors.
  const message = error instanceof Error && /^(S3 |Manifest integrity mismatch\.|Block integrity mismatch\.|Invalid host-owned descriptor\.|Search identity mismatch\.)/.test(error.message) ? error.message : 'Qualification failed (sanitized).';
  console.log(JSON.stringify({ failure: message })); process.exitCode = 1;
} finally { await rm(directory, { recursive: true, force: true }); }
