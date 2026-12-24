import { readFile } from 'node:fs/promises';
import { openSearch, httpRangeTransport } from './reader.mjs';

const [authorityPath, manifestUrl, query, ...flags] = process.argv.slice(2);

if (!authorityPath || !manifestUrl || !query || flags.some(f => !['--regex', '--ignore-case'].includes(f))) throw Error('Usage: node cli.mjs TRUSTED_LOCAL_AUTHORITY_JSON MANIFEST_URL QUERY [--regex] [--ignore-case]');

// Authority must be independently selected by the operator, never downloaded
// from the query's manifest endpoint and treated as its own authorization.
const expected = JSON.parse(await readFile(authorityPath, 'utf8'));
const response = await fetch(manifestUrl, { signal: AbortSignal.timeout(10000) });

if (Number(response.headers.get('Content-Length')) > 2 * 1024 * 1024) { await response.body?.cancel();

  throw Error('Manifest too large.'); }

if (!response.ok) throw Error(`Manifest HTTP ${response.status}`);

const parts = []; let size = 0;

for await (const part of response.body) { size += part.length;

  if (size > 2 * 1024 * 1024) throw Error('Manifest too large.');

  parts.push(part); }

const manifestBytes = new Uint8Array(Buffer.concat(parts)), manifest = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(manifestBytes));
const wasmBinary = await readFile(new URL('node_modules/@journeyapps/wa-sqlite/dist/wa-sqlite-async.wasm', import.meta.url));
const search = await openSearch(manifest, httpRangeTransport(new URL('source.sqlite', manifestUrl), fetch, manifest.bytes), { wasmBinary, expected, manifestBytes });

try { console.log(JSON.stringify(await search.search({ query, regex: flags.includes('--regex'), ignoreCase: flags.includes('--ignore-case') }), null, 2)); }
finally { await search.close(); }
