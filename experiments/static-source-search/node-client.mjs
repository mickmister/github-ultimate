import { Worker } from 'node:worker_threads';
/** Worker lifecycle for cancellation, NOT a security sandbox. Explicitly avoid
 * copying host credential environment into the query worker. */
export function createSearchWorker() {
  return new Worker(new URL('./node-worker.mjs', import.meta.url), { env: {}, execArgv: [] });
}
/** One query per worker, deadline includes initialization/network/CPU.
 * Trusted transport stays in the host. */
export function isolatedSearch(manifest, transport, options, { signal, expected, manifestBytes, wasmBinary } = {}) {
  return new Promise((resolve, reject) => {
    const controller = new AbortController(), worker = createSearchWorker();
    let rangeActive = false, finished = false;
    const finish = (error, value) => {
      if (finished) return; finished = true;
      clearTimeout(timer); signal?.removeEventListener('abort', abort); controller.abort(); void worker.terminate();
      error ? reject(error) : resolve(value);
    };
    const abort = () => finish(Error('Search cancelled.'));
    const timer = setTimeout(() => finish(Error('Search deadline exceeded.')), 30000);
    signal?.addEventListener('abort', abort, { once: true });
    worker.on('error', () => finish(Error('Search worker failed.')));
    worker.on('exit', () => { if (!finished) finish(Error('Search worker exited.')); });
    worker.on('message', async message => {
      if (finished) return;
      if (message.operation === 'ready') {
        if (message.environmentEmpty !== true) finish(Error('Search worker environment rejected.'));
        return;
      }
      if (message.operation === 'range') {
        if (rangeActive || !Number.isSafeInteger(message.start) || !Number.isSafeInteger(message.end) || message.start < 0 || message.end <= message.start || message.end > manifest.bytes || message.end - message.start > 256 * 1024) return finish(Error('Invalid worker range.'));
        rangeActive = true;
        try {
          const bytes = await transport(message.start, message.end, controller.signal);
          if (finished) return;
          if (!(bytes instanceof Uint8Array) || bytes.length !== message.end - message.start) throw Error();
          const exact = Uint8Array.from(bytes); // never detach a shared host cache
          worker.postMessage({ operation: 'range', bytes: exact }, [exact.buffer]);
        } catch { finish(Error('Search transport failed.')); }
        finally { rangeActive = false; }
      } else if (message.operation === 'result') finish(undefined, message.result);
      else finish(Error('Search failed.'));
    });
    if (signal?.aborted) abort();
    else worker.postMessage({ manifest, options, expected, manifestBytes, wasmBinary });
  });
}
