// Opt-in maintained-build smoke. Does not register a Pi tool or alter old worker.
import { build } from 'esbuild';
import { readFile, writeFile, mkdir, rm, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { basename } from 'node:path';
import { bundleLicenses } from './bundle-licenses.mjs';
import { buildSourceSearchWorker } from './build-source-search-worker.mjs';
import { payloadSize } from './publish-hosted.mjs';

const output = 'experiments/static-source-search/output/packaging';

await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });
const root = 'experiments/static-source-search/node_modules/@journeyapps/wa-sqlite';
const wasm = await readFile(`${root}/dist/wa-sqlite-async.wasm`);
const hash = createHash('sha256').update(wasm).digest('hex').slice(0, 16);
const wasmName = `index-sqlite-${hash}.wasm`;

await writeFile(`${output}/${wasmName}`, wasm);
const worker = await build({ entryPoints: ['experiments/static-source-search/worker.mjs'], outdir: output, entryNames: 'index-search-[hash]', bundle: true, format: 'esm', platform: 'browser', target: ['chrome120', 'safari16.4'], minify: true, metafile: true, plugins: [{ name: 'paired-wasm', setup(build) { build.onLoad({ filter: /reader\.mjs$/ }, async args => ({ contents: (await readFile(args.path, 'utf8')).replace("new URL('./sqlite.wasm', import.meta.url)", `new URL('./${wasmName}', import.meta.url)`), loader: 'js' })); } }] });
const previous = await buildSourceSearchWorker(output);
let notices = await bundleLicenses({ inputs: { ...worker.metafile.inputs, ...previous.metafile.inputs } });

// A copied binary is not in esbuild's JS graph: explicitly add its distribution
// notices, including bundled SQLite/PowerSync notices rather than infer from JS.
for (const name of await readdir(root)) if (/^(LICENSE|NOTICE|COPYING)/i.test(name)) notices += `\nWASM distribution ${name}\n` + await readFile(`${root}/${name}`, 'utf8');
await writeFile(`${output}/THIRD_PARTY_LICENSES.txt`, notices);
const entry = Object.entries(worker.metafile.outputs).find(([, v]) => v.entryPoint)?.[0];
const bytes = await payloadSize(output);

console.log(JSON.stringify({ worker: basename(entry), wasm: wasmName, wasmBytes: wasm.length, oldWorkerPreserved: true, smokePayloadBytes: bytes, smokeWithin12MiB: bytes <= 12 * 1024 * 1024, productionPayload: 'not measured: isolated smoke only', memoryGate: 'failed; no promotion' }, null, 2));

if (bytes > 12 * 1024 * 1024) process.exitCode = 2;
