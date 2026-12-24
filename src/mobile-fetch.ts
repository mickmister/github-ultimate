/** Adapt Request objects to Expo fetch without changing an already-signed URL. */
export type MobileFetchObservation = { operation: string; method: string; durationMs: number; status?: number };

export function createMobileFetch(fetcher: typeof fetch, observe?: (value: MobileFetchObservation) => void, service: 'pi' | 'github' = 'pi'): typeof fetch {
  return async (input, init) => {
    // React Native's whatwg-fetch Request appends/replaces a `_` query parameter
    // for no-store/no-cache GETs. Doing that after SigV4 signing breaks the URL
    // and R2 rejects the unexpected parameter with 501 NotImplemented.
    const { cache, ...options } = init ?? {};
    const request = new Request(input, options);

    // Expo's native fetch does not implement Request.cache. Express cache intent
    // through HTTP instead, without altering any pre-existing signed header.
    if (!request.headers.has('cache-control')) {
      if (cache === 'no-store') request.headers.set('cache-control', 'no-cache, no-store');
      else if (cache === 'no-cache' || cache === 'reload') request.headers.set('cache-control', 'no-cache');
    }

    const url = new URL(request.url), started = Date.now();
    const telemetry = /\/telemetry\/(?:pi-agent|mobile)\//.test(url.pathname);
    const s3 = request.headers.get('authorization')?.startsWith('AWS4-HMAC-SHA256');
    const operation = s3 ? request.method === 'PUT' ? 's3.write' : url.searchParams.has('list-type') || url.searchParams.has('versions') ? 's3.list' : 's3.read'
      : service === 'github' ? url.hostname === 'github.com' ? 'github.oauth' : url.hostname === 'api.github.com' ? 'github.api' : 'vd.api' : 'inference.request';
    let status: number | undefined;

    try {
      const response = await fetcher(request.url, {
        ...options, method: request.method, headers: request.headers,
        // Keep textual init bodies on Expo's string transport path. OAuth form
        // posts must not be needlessly re-encoded through RN Blob/FileReader.
        // Request inputs (including signed binary S3 uploads) still need reading.
        body: ['GET', 'HEAD'].includes(request.method) ? undefined : typeof options.body === 'string' ? options.body : await request.arrayBuffer(),
        signal: request.signal,
      });

      status = response.status;

      return response;
    } finally {
      if (!telemetry) { try { observe?.({ operation, method: request.method, durationMs: Math.max(0, Date.now() - started), status }); } catch { /* Diagnostics never fail user requests. */ } }
    }
  };
}
