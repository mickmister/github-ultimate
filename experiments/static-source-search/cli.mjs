import { readFile } from 'node:fs/promises';
import { openSearch, httpRangeTransport } from './reader.mjs';
const [manifestUrl, query, ...flags] = process.argv.slice(2);
if (!manifestUrl || !query || flags.some(f => !['--regex', '--ignore-case'].includes(f))) throw Error('Usage: node cli.mjs MANIFEST_URL QUERY [--regex] [--ignore-case]');
const response = await fetch(manifestUrl);
if (!response.ok) throw Error(`Manifest HTTP ${response.status}`);
const manifest = await response.json();
const wasmBinary = await readFile(new URL('node_modules/@journeyapps/wa-sqlite/dist/wa-sqlite-async.wasm', import.meta.url));
const search = await openSearch(manifest, httpRangeTransport(new URL(manifest.database, manifestUrl)), { wasmBinary });
try { console.log(JSON.stringify(await search.search({ query, regex: flags.includes('--regex'), ignoreCase: flags.includes('--ignore-case') }), null, 2)); }
finally { await search.close(); }
