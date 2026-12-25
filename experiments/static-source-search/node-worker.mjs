import { parentPort } from 'node:worker_threads';
import { openSearch } from './reader.mjs';
import { aggregateSearch } from './source-only.mjs';

parentPort.postMessage({ operation: 'ready', environmentEmpty: Object.keys(process.env).length === 0 });
let pending;

parentPort.on('message', async message => {
  if (message.operation === 'range') { const resolve = pending;

    pending = undefined; resolve?.(message.bytes);

    return; }

  let search;
  const started = performance.now(), baseline = process.memoryUsage(), samples = [];
  const sample = stage => samples.push({ stage, ms: performance.now() - started, ...process.memoryUsage(), wasmBytes: search?.stats().wasmBytes });

  sample('start'); const interval = setInterval(() => sample('interval'), 10);

  try {
    const readRange = (start, end) => new Promise(resolve => { pending = resolve; parentPort.postMessage({ operation: 'range', start, end }); });
    let result, startup, startupMs, warm = [];

    if (message.aggregateBytes) {
      startupMs = performance.now() - started;
      result = await aggregateSearch(message.aggregateBytes, message.options);
      sample('aggregate-complete');
      parentPort.postMessage({ operation: 'cold-complete' });

      for (let i = 0; i < (message.repeats ?? 0); i++) { const at = performance.now(); const value = await aggregateSearch(message.aggregateBytes, message.options);

        warm.push({ ms: performance.now() - at, complete: value.complete, matches: value.results.length }); sample('repeat'); }
    } else {
      search = await openSearch(message.manifest, readRange, { expected: message.expected, manifestBytes: message.manifestBytes, wasmBinary: message.wasmBinary, rangeBytes: message.rangeBytes });
      startup = search.stats(); startupMs = performance.now() - started; sample('open');
      result = await search.search(message.options); sample('query');
      parentPort.postMessage({ operation: 'cold-complete' });

      for (let i = 0; i < (message.repeats ?? 0); i++) { const value = await search.search(message.options);

        warm.push({ ms: value.ms, bytes: value.bytes, requests: value.requests, complete: value.complete, matches: value.results.length }); sample('repeat'); }

      await search.close(); sample('close');
    }

    const measurement = { startup, startupMs, workerMs: performance.now() - started, warm, memory: { baseline, intervalMs: 10, samples, description: 'Observed worker/process samples, not OS peak; synchronous CPU may block interval sampling. RSS is process-wide. Close does not release WASM linear memory; worker termination is separate.' } };

    parentPort.postMessage({ operation: 'result', result: { ...result, measurement } });
  } catch { parentPort.postMessage({ operation: 'error' }); }
  finally { clearInterval(interval); await search?.close(); }
});
