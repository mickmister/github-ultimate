import { IndexedSourceObjectStore, SourceObjectCache } from '../src/source-object-cache';
import type { SourceCacheRequest } from './source-search-client';
import { validateSourcePattern } from '../src/source-search';

const cache = new SourceObjectCache(new IndexedSourceObjectStore());
let queue = Promise.resolve();

self.onmessage = (event: MessageEvent<{ id: number; request: SourceCacheRequest }>) => {
  const { id, request } = event.data;

  queue = queue.then(async () => {
    try {
      let value: unknown;

      if (request.operation === 'status') value = cache.status();
      else if (request.operation === 'validate') { validateSourcePattern(request.pattern); value = true; }
      else if (request.operation === 'put') value = await cache.put(request.partition, request.oid, request.bytes);
      else if (request.operation === 'read') value = await cache.read(request.partition, request.oid, request.size);
      else if (request.operation === 'has') value = Boolean(await cache.get(request.partition, request.oid, request.size));
      else if (request.operation === 'tree') value = await cache.tree(request.partition, request.oid, request.entries);
      else if (request.operation === 'search') value = await cache.search(request.partition, request.oid, request.size, request.pattern);

      self.postMessage({ id, value });
    } catch (error) { self.postMessage({ id, error: error instanceof Error ? error.message : 'Source worker failed.' }); }
  });
};
