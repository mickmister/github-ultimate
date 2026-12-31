// Trusted Node-only host. Environment and signer never cross the reader/worker
// interface. One configured connection, fixed isolated qualification prefix.
import { AwsClient } from 'aws4fetch';

const prefix = 'static-source-search/task-3vt.52.4/';

export function localS3() {
  const { AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, AWS_SESSION_TOKEN, AWS_DEFAULT_REGION, AWS_ENDPOINT_URL_S3, S3_CACHE_BUCKET, S3_CACHE_PATH_STYLE } = process.env;

  if (![AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, AWS_DEFAULT_REGION, AWS_ENDPOINT_URL_S3, S3_CACHE_BUCKET].every(Boolean)) throw Error('S3 host configuration unavailable.');

  const base = new URL(AWS_ENDPOINT_URL_S3);

  if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash || !/^[a-z0-9][a-z0-9.-]+[a-z0-9]$/.test(S3_CACHE_BUCKET)) throw Error('Invalid S3 host configuration.');

  if (S3_CACHE_PATH_STYLE === 'true' || S3_CACHE_PATH_STYLE === '1') base.pathname = base.pathname.replace(/\/$/, '') + '/' + S3_CACHE_BUCKET + '/';
  else { base.hostname = S3_CACHE_BUCKET + '.' + base.hostname; base.pathname = base.pathname.replace(/\/$/, '') + '/'; }

  const signer = new AwsClient({ accessKeyId: AWS_ACCESS_KEY_ID, secretAccessKey: AWS_SECRET_ACCESS_KEY, sessionToken: AWS_SESSION_TOKEN, service: 's3', region: AWS_DEFAULT_REGION, retries: 0 });

  const url = key => {
    if (typeof key !== 'string' || !key.startsWith(prefix) || new TextEncoder().encode(key).length > 1024 || /[\x00-\x1f\x7f]/.test(key) || key.split('/').some(x => x === '.' || x === '..')) throw Error('S3 host key rejected.');

    const result = new URL(base);

    result.pathname += key.split('/').map(encodeURIComponent).join('/');

    return result;
  };

  const send = async (key, init, signal) => {
    try {
      signal?.throwIfAborted();
      const signed = await signer.sign(url(key), { ...init, aws: { allHeaders: true } });

      signal?.throwIfAborted();

      return await fetch(signed, { signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(30000)]) : AbortSignal.timeout(30000), redirect: 'error', cache: 'no-store' });
    } catch { throw Error('S3 host request failed or cancelled.'); }
  };

  const bounded = async (response, size, signal) => {
    const reader = response.body?.getReader();

    if (!reader) throw Error('S3 empty response.');

    const bytes = new Uint8Array(size); let at = 0;

    const abort = () => { void reader.cancel().catch(() => {}); };

    signal?.addEventListener('abort', abort, { once: true });

    try {
      signal?.throwIfAborted();

      while (true) {
        const { done, value } = await reader.read();

        signal?.throwIfAborted();

        if (done) break;

        if (at + value.length > size) throw Error('S3 host response exceeded bound.');

        bytes.set(value, at); at += value.length;
      }

      if (at !== size) throw Error('S3 host response size mismatch.');

      return bytes;
    } catch { throw Error('S3 host body failed or cancelled.'); }
    finally { signal?.removeEventListener('abort', abort); await reader.cancel().catch(() => {}); reader.releaseLock(); }
  };

  return {
    async create(key, bytes) {
      const response = await send(key, { method: 'PUT', headers: { 'If-None-Match': '*', 'Content-Type': 'application/octet-stream' }, body: bytes });

      await response.body?.cancel().catch(() => {});

      // An existing key is verified by exact readback by the publisher, never replaced.
      if (!response.ok && response.status !== 412) throw Error(`S3 create HTTP ${response.status}.`);

      return response.status;
    },
    async object(key, size, signal) {
      if (!Number.isSafeInteger(size) || size < 1 || size > 32 * 1024 * 1024) throw Error('S3 object bound rejected.');

      const response = await send(key, {}, signal);

      if (response.status !== 200 || response.headers.has('Content-Encoding')) { await response.body?.cancel();

        throw Error(`S3 object HTTP ${response.status}.`); }

      return bounded(response, size, signal);
    },
    pin(descriptor) {
      if (!descriptor || !/^[a-f0-9]{40}$/.test(descriptor.commit) || typeof descriptor.repository !== 'string' || !/^[a-f0-9]{64}$/.test(descriptor.manifestDigest) || !Number.isSafeInteger(descriptor.bytes) || descriptor.bytes < 4096 || descriptor.bytes > 64 * 1024 * 1024 || !Number.isSafeInteger(descriptor.manifestBytes) || descriptor.manifestBytes < 1 || descriptor.manifestBytes > 2 * 1024 * 1024) throw Error('Invalid host-owned descriptor.');

      descriptor = structuredClone(descriptor); url(descriptor.databaseKey); url(descriptor.manifestKey);
      let active = false;

      return {
        async manifest(signal) {
          signal = signal ? AbortSignal.any([signal, AbortSignal.timeout(30000)]) : AbortSignal.timeout(30000);
          const response = await send(descriptor.manifestKey, {}, signal);

          if (response.status !== 200 || response.headers.has('Content-Encoding')) { await response.body?.cancel();

            throw Error(`S3 manifest HTTP ${response.status}.`); }

          return bounded(response, descriptor.manifestBytes, signal);
        },
        async readRange(start, end, signal) {
          signal = signal ? AbortSignal.any([signal, AbortSignal.timeout(30000)]) : AbortSignal.timeout(30000);

          if (active || ![start, end].every(Number.isSafeInteger) || start < 0 || end <= start || end > descriptor.bytes || end - start > 256 * 1024) throw Error('S3 host range rejected or busy.');

          active = true;

          try {
            const response = await send(descriptor.databaseKey, { headers: { Range: `bytes=${start}-${end - 1}` } }, signal);

            if (response.status !== 206 || response.headers.get('Content-Range') !== `bytes ${start}-${end - 1}/${descriptor.bytes}` || response.headers.has('Content-Encoding') || response.headers.has('Content-Length') && response.headers.get('Content-Length') !== String(end - start)) { await response.body?.cancel();

              throw Error(`S3 range HTTP ${response.status} or invalid headers.`); }

            return await bounded(response, end - start, signal);
          } finally { active = false; }
        }
      };
    }
  };
}
