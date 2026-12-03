/** Adapt Request objects to Expo fetch without changing an already-signed URL. */
export function createMobileFetch(fetcher: typeof fetch): typeof fetch {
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
    return fetcher(request.url, {
      ...options, method: request.method, headers: request.headers,
      body: ['GET', 'HEAD'].includes(request.method) ? undefined : await request.arrayBuffer(),
      signal: request.signal,
    });
  };
}
