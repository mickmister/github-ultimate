// Trusted Varlock host only. Never log configuration/provider bodies/signed URLs.
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { localS3 } from './local-s3.mjs';
import { isolatedSearch } from './node-client.mjs';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const directory = await mkdtemp(join(tmpdir(), 'source-s3-'));
const cases = [
  { name: 'rare', query: 'Source blob integrity mismatch.' },
  { name: 'identifier', query: 's3Read' },
  { name: 'ignorecase', query: 's3read', ignoreCase: true },
  { name: 'alternatives-path', query: 's3Read|s3Upload', regex: true, pathGlob: 'src/s3-protocol.ts' },
  { name: 'broad', query: 'import' },
  { name: 'short', query: '=>' }
];
let stage = 'build';

try {
  const commit = 'a2829c177b4bc883ecce9d5ebbaefda5ddc52b73';
  const buildStarted = performance.now();

  execFileSync('python3', [new URL('./index.py', import.meta.url).pathname, '--repo', new URL('../../', import.meta.url).pathname, '--revision', commit, '--output', join(directory, 'index')]);
  const buildValidationMs = performance.now() - buildStarted;
  const raw = await readFile(join(directory, 'index/manifest.json')), manifest = JSON.parse(raw), db = await readFile(join(directory, 'index/source.sqlite'));
  const expected = JSON.parse(await readFile(join(directory, 'index/authority.json')));
  const aggregate = await readFile(join(directory, 'index/source-only.json')), aggregateDigest = digest(aggregate);
  const root = `static-source-search/task-3vt.52.4/semantic-v2/${commit}/${digest(db)}/`;
  const descriptor = { ...expected, manifestBytes: raw.length, databaseKey: root + 'source.sqlite', manifestKey: root + expected.manifestDigest + '.json', aggregateKey: root + aggregateDigest + '-source-only.json' };

  stage = 'host-configuration';
  const host = localS3(), statuses = [];

  stage = 'create-only-publication';
  statuses.push(await host.create(descriptor.databaseKey, db)); statuses.push(await host.create(descriptor.manifestKey, raw)); statuses.push(await host.create(descriptor.aggregateKey, aggregate));
  stage = 'publication-readback';
  const pinned = host.pin(descriptor);

  if (digest(await pinned.manifest()) !== expected.manifestDigest || digest(await pinned.readRange(0, 32768)) !== manifest.blocks[0]) throw Error('Publication readback mismatch.');

  if (digest(await host.object(descriptor.aggregateKey, aggregate.length)) !== aggregateDigest) throw Error('Publication readback mismatch.');

  console.log(JSON.stringify({ publication: 'offline semantic validated; create-only; manifest/block/aggregate readback', descriptor, statuses, buildValidationMs, sourceBytes: manifest.sourceBytes, files: manifest.files, aggregateBytes: aggregate.length }));
  const wasmBinary = await readFile(new URL('node_modules/@journeyapps/wa-sqlite/dist/wa-sqlite-async.wasm', import.meta.url));
  // Local same-matcher oracle; no network caches survive into a measured trial.
  const oracles = new Map();

  for (const options of cases) {
    const value = await isolatedSearch(manifest, async (s, e) => new Uint8Array(db.subarray(s, e)), { ...options, fullScan: true, maxBytes: 64 * 1024 * 1024 }, { wasmBinary, expected, manifestBytes: raw });

    oracles.set(options.name, { results: value.results, complete: value.complete, reason: value.reason });
  }

  const rangeBytes = process.argv.includes('--coalesce-256') ? 262144 : 32768;

  for (const mode of rangeBytes === 262144 ? ['index-256KiB'] : ['index-32KiB', 'source-only-aggregate']) {
    for (const options of cases) {
      for (let trial = 1; trial <= 5; trial++) {
        const started = performance.now(), baseline = process.memoryUsage(); let bytes = 0, requests = 0;
        const signal = AbortSignal.timeout(30000), samples = [];
        const interval = setInterval(() => samples.push({ ms: performance.now() - started, rss: process.memoryUsage().rss }), 10);

        try {
          let manifestMs = 0, sourceDownloadMs = 0, value;

          if (mode === 'source-only-aggregate') {
            const at = performance.now();

            requests++; bytes += aggregate.length;
            const body = await host.object(descriptor.aggregateKey, aggregate.length, signal);

            sourceDownloadMs = performance.now() - at;

            if (digest(body) !== aggregateDigest) throw Error('Aggregate integrity mismatch.');

            value = await isolatedSearch(manifest, undefined, options, { signal, aggregateBytes: body, repeats: 3 });
          } else {
            const at = performance.now();

            requests++; bytes += raw.length;
            const body = await pinned.manifest(signal);

            manifestMs = performance.now() - at;
            value = await isolatedSearch(manifest, async (s, e, cancel) => { requests++; bytes += e - s;

              return pinned.readRange(s, e, cancel); }, options, { signal, wasmBinary, expected, manifestBytes: body, repeats: 3, rangeBytes });
          }

          const wanted = oracles.get(options.name);
          const agrees = JSON.stringify(value.results) === JSON.stringify(wanted.results) && value.complete === wanted.complete && value.reason === wanted.reason;

          console.log(JSON.stringify({ mode, case: options.name, trial, coldCompletionMs: manifestMs + sourceDownloadMs + value.measurement.coldCompletionMs, ms: performance.now() - started, firstResult: 'completion (not streaming)', manifestMs, sourceDownloadMs, wasmAssetBytes: mode.startsWith('index') ? wasmBinary.length : 0, manifestBytes: mode.startsWith('index') ? raw.length : 0, bytes, requests, accounting: 'bytes/requests include warm repeats; coldIndexBytes = startup.bytes + query.bytes; manifest charged separately', coldBytes: mode.startsWith('index') ? raw.length + value.measurement.startup.bytes + value.bytes : aggregate.length, coldRequests: mode.startsWith('index') ? 1 + value.measurement.startup.requests + value.requests : 1, complete: value.complete, reason: value.reason, matches: value.results.length, agrees, resultDigest: digest(JSON.stringify(value.results)), measurement: value.measurement, hostMemory: { baseline, intervalMs: 10, samples, after: process.memoryUsage() } }));
        } catch {
          console.log(JSON.stringify({ mode, case: options.name, trial, ms: performance.now() - started, bytes, requests, failure: 'Trial failed or 30s lifetime exhausted (sanitized)', complete: false, hostMemory: { baseline, intervalMs: 10, samples, after: process.memoryUsage() } }));
        } finally { clearInterval(interval); }
      }
    }
  }
} catch (error) {
  const reason = /^(S3 (create|range|manifest|object) HTTP \d{3}(\.| or invalid headers\.)|S3 host configuration unavailable\.|S3 host request failed or cancelled\.|S3 host body failed or cancelled\.|Publication readback mismatch\.)$/.test(error?.message) ? error.message : 'Sanitized setup failure.';

  console.log(JSON.stringify({ stage, failure: reason })); process.exitCode = 1;
} finally { await rm(directory, { recursive: true, force: true }); }
