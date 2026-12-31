// Qualification only: inspect the published binary, then prove whether a caller
// supplied 64MiB memory is actually used. Never patches/rebuilds the binary.
import { readFile } from 'node:fs/promises';
import init from '@journeyapps/wa-sqlite/dist/wa-sqlite-async.mjs';

const wasmBinary = await readFile(new URL('node_modules/@journeyapps/wa-sqlite/dist/wa-sqlite-async.wasm', import.meta.url));
let at = 8;

function uint() { let n = 0, shift = 0, b;

  do { b = wasmBinary[at++]; n += (b & 127) * 2 ** shift; shift += 7; } while (b & 128);

  return n; }

const memories = [];

while (at < wasmBinary.length) {
  const id = wasmBinary[at++], size = uint(), end = at + size;

  if (id === 5) { const count = uint();

    for (let i = 0; i < count; i++) { const flags = uint(), initial = uint(), maximum = flags & 1 ? uint() : null;

      memories.push({ flags, initialPages: initial, maximumPages: maximum }); } }

  at = end;
}

const supplied = new WebAssembly.Memory({ initial: 256, maximum: 1024 });
const module = await init({ wasmBinary, wasmMemory: supplied, printErr() {} });
const before = module.HEAPU8.byteLength;
const ptr = module._malloc(65 * 1024 * 1024);
const after = module.HEAPU8.byteLength;

if (ptr) module._free(ptr);

const result = { package: '@journeyapps/wa-sqlite@2.0.11', wasmBytes: wasmBinary.length, importsMemory: WebAssembly.Module.imports(new WebAssembly.Module(wasmBinary)).some(x => x.kind === 'memory'), memories, suppliedMemoryUsed: module.HEAPU8.buffer === supplied.buffer, before, after, allocation65MiBSucceeded: Boolean(ptr), diagnosticOnly: true, historical64MiBCapability: after <= 64 * 1024 * 1024 && module.HEAPU8.buffer === supplied.buffer };

console.log(JSON.stringify(result, null, 2));
// Capability evidence only; normal workload qualification uses observed memory.
process.exitCode = 0;
