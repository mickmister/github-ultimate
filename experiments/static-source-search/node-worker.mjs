import { parentPort } from 'node:worker_threads';
import { openSearch } from './reader.mjs';
// Boolean only: never return environment names/values to query callers.
parentPort.postMessage({ operation: 'ready', environmentEmpty: Object.keys(process.env).length === 0 });
let pending;
parentPort.on('message', async message => {
  if (message.operation === 'range') { const resolve = pending; pending = undefined; resolve?.(message.bytes); return; }
  let search;
  try {
    const readRange = (start, end) => new Promise(resolve => { pending = resolve; parentPort.postMessage({ operation: 'range', start, end }); });
    search = await openSearch(message.manifest, readRange, { expected: message.expected, manifestBytes: message.manifestBytes, wasmBinary: message.wasmBinary });
    const result = await search.search(message.options);
    parentPort.postMessage({ operation: 'result', result });
  } catch { parentPort.postMessage({ operation: 'error' }); }
  finally { await search?.close(); }
});
