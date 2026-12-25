import { openSearch, httpRangeTransport } from './reader.mjs';

let search;
let queue = Promise.resolve();

self.onmessage = ({ data: { id, operation, manifest, url, options, expected, manifestBytes } }) => {
  queue = queue.then(async () => {
    try {
      let result;

      if (operation === 'open') { await search?.close(); search = await openSearch(manifest, httpRangeTransport(url, fetch, manifest.bytes), { expected, manifestBytes }); result = search.stats(); }
      else if (operation === 'search') result = await search.search(options);
      else if (operation === 'close') { await search.close(); result = true; }
      else throw Error('Unknown source-search operation.');

      self.postMessage({ id, result });
    } catch (error) { self.postMessage({ id, error: error.message }); }
  });
};
