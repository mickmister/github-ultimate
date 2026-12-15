import init from '@journeyapps/wa-sqlite/dist/wa-sqlite-async.mjs';
import * as SQLite from '@journeyapps/wa-sqlite';
import { FacadeVFS } from '@journeyapps/wa-sqlite/src/FacadeVFS.js';
import { RE2JS } from 're2js';

const hex = bytes => [...bytes].map(x => x.toString(16).padStart(2, '0')).join('');
const fold = text => text.replace(/[A-Z]/g, x => x.toLowerCase());
const phrase = text => '"' + text.replaceAll('"', '""') + '"';

/** Inject this transport from a trusted S3 host; never pass credentials to agent code. */
export function httpRangeTransport(url, fetcher = fetch) {
  return async (start, end, signal) => {
    const deadline = AbortSignal.timeout(10000);
    const response = await fetcher(url, { headers: { Range: `bytes=${start}-${end - 1}` }, signal: signal ? AbortSignal.any([signal, deadline]) : deadline });
    if (response.status !== 206 || response.headers.get('Content-Range')?.split('/')[0] !== `bytes ${start}-${end - 1}`) {
      await response.body?.cancel();
      throw Error('Expected exact HTTP 206 Content-Range; refusing a whole-object download.');
    }
    const declared = response.headers.get('Content-Length');
    if (declared !== null && Number(declared) !== end - start) { await response.body?.cancel(); throw Error('Range length mismatch.'); }
    const reader = response.body.getReader(), parts = [];
    let length = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        length += value.length;
        if (length > end - start) throw Error('Range response exceeded expected size.');
        parts.push(value);
      }
    } finally { await reader.cancel(); }
    if (length !== end - start) throw Error('Short range response.');
    const result = new Uint8Array(length);
    let offset = 0;
    for (const part of parts) { result.set(part, offset); offset += part.length; }
    return result;
  };
}

class RangeVFS extends FacadeVFS {
  constructor(module, manifest, readRange, cacheBytes) {
    super('source-range', module);
    this.manifest = manifest; this.readRange = readRange; this.cacheBytes = cacheBytes;
    this.cache = new Map(); this.cachedBytes = 0; this.requests = 0; this.bytes = 0;
    this.budget = Infinity; this.error = undefined;
  }
  jOpen(name, id, flags, out) {
    if (!name?.includes('source.sqlite') || !(flags & SQLite.SQLITE_OPEN_READONLY)) return SQLite.SQLITE_CANTOPEN;
    out.setInt32(0, SQLite.SQLITE_OPEN_READONLY, true); return SQLite.SQLITE_OK;
  }
  jClose() { return SQLite.SQLITE_OK; }
  jFileSize(id, out) { out.setBigInt64(0, BigInt(this.manifest.bytes), true); return SQLite.SQLITE_OK; }
  jAccess(name, flags, out) { out.setInt32(0, 0, true); return SQLite.SQLITE_OK; }
  jWrite() { return SQLite.SQLITE_READONLY; }
  jTruncate() { return SQLite.SQLITE_READONLY; }
  async jRead(id, target, offset) {
    try {
      if (this.signal?.aborted) throw Error('Search cancelled.');
      const { bytes: size, blockSize, blocks } = this.manifest;
      const end = Math.min(offset + target.length, size);
      target.fill(0);
      for (let at = offset; at < end;) {
        const block = Math.floor(at / blockSize), start = block * blockSize, stop = Math.min(start + blockSize, size);
        let data = this.cache.get(block);
        if (!data) {
          if (this.bytes + stop - start > this.budget) throw Error('Search download budget exhausted.');
          this.requests++;
          data = await this.readRange(start, stop, this.signal);
          this.bytes += data.length;
          if (data.length !== stop - start || hex(new Uint8Array(await crypto.subtle.digest('SHA-256', data))) !== blocks[block]) throw Error('Index block integrity mismatch.');
          while (this.cachedBytes + data.length > this.cacheBytes && this.cache.size) {
            const first = this.cache.keys().next().value;
            this.cachedBytes -= this.cache.get(first).length; this.cache.delete(first);
          }
          if (data.length <= this.cacheBytes) { this.cache.set(block, data); this.cachedBytes += data.length; }
        } else { this.cache.delete(block); this.cache.set(block, data); }
        const take = Math.min(end - at, stop - at);
        target.set(data.subarray(at - start, at - start + take), at - offset); at += take;
      }
      return end - offset < target.length ? SQLite.SQLITE_IOERR_SHORT_READ : SQLite.SQLITE_OK;
    } catch (error) { this.error = error; return SQLite.SQLITE_IOERR; }
  }
}

/** Conservative optimization: literal regexes and literal alternatives only. */
function regexLiterals(query) {
  const alternatives = [''];
  for (let i = 0; i < query.length; i++) {
    const c = query[i];
    if (c === '\\') {
      const next = query[++i];
      if (!next || !'\\.^$*+?()[]{}|'.includes(next)) return null;
      alternatives[alternatives.length - 1] += next;
    } else if (c === '|') alternatives.push('');
    else if ('.^$*+?()[]{}'.includes(c)) return null;
    else alternatives[alternatives.length - 1] += c;
  }
  return alternatives;
}

export async function openSearch(manifest, readRange, { wasmBinary, cacheBytes = 8 * 1024 * 1024 } = {}) {
  if (manifest.format !== 'static-source-sqlite-v1' || !/^[a-f0-9]{40}$/.test(manifest.commit) || manifest.database !== 'source.sqlite' ||
      !Number.isSafeInteger(manifest.bytes) || manifest.bytes < 4096 || manifest.bytes > 512 * 1024 * 1024 || manifest.blockSize !== 32768 ||
      !Array.isArray(manifest.blocks) || manifest.blocks.length !== Math.ceil(manifest.bytes / manifest.blockSize) || manifest.blocks.some(h => !/^[a-f0-9]{64}$/.test(h))) throw Error('Invalid search manifest.');
  const module = await init(wasmBinary ? { wasmBinary } : { locateFile: () => new URL('./sqlite.wasm', import.meta.url).href });
  const sqlite = SQLite.Factory(module), vfs = new RangeVFS(module, manifest, readRange, cacheBytes);
  await vfs.isReady(); sqlite.vfs_register(vfs, false);
  // Opening itself is bounded as well as individual searches.
  vfs.budget = 4 * 1024 * 1024;
  const db = await sqlite.open_v2('source.sqlite', SQLite.SQLITE_OPEN_READONLY, vfs.name);
  await sqlite.exec(db, 'PRAGMA query_only=ON; PRAGMA temp_store=MEMORY; PRAGMA cache_size=-1024');
  let queue = Promise.resolve();
  async function run(options) {
    const { query, regex = false, ignoreCase = false, pathGlob, context = 1, limit = 100, maxBytes = 8 * 1024 * 1024, maxFiles = 2000, signal } = options;
    if (typeof query !== 'string' || !query || query.length > 200 || query.includes('\n') || query.includes('\r') || !Number.isInteger(limit) || limit < 1 || limit > 1000 || !Number.isInteger(context) || context < 0 || context > 10 ||
        !Number.isSafeInteger(maxBytes) || maxBytes < 0 || maxBytes > 64 * 1024 * 1024 || !Number.isInteger(maxFiles) || maxFiles < 1 || maxFiles > 10000 || pathGlob !== undefined && (typeof pathGlob !== 'string' || pathGlob.length > 500)) throw Error('Invalid search options.');
    const compiled = regex ? RE2JS.compile(query, ignoreCase ? RE2JS.CASE_INSENSITIVE : 0) : undefined;
    const literals = regex ? regexLiterals(query) : [query];
    const indexed = literals && literals.every(s => [...s].length >= 3 && (!ignoreCase || /^[\x00-\x7f]+$/.test(s)));
    const column = ignoreCase ? 'folded' : 'body';
    // detail=column avoids position payloads. Intersect grams, then verify adjacency
    // against original text; missing positions only add candidates, never matches.
    const match = indexed ? literals.map(s => {
      const chars = [...(ignoreCase ? fold(s) : s)], grams = new Set();
      for (let i = 0; i + 2 < chars.length; i++) grams.add(chars.slice(i, i + 3).join(''));
      return '(' + [...grams].map(g => `${column}:${phrase(g)}`).join(' AND ') + ')';
    }).join(' OR ') : null;
    const where = [pathGlob === undefined ? '1' : 'path GLOB ?'];
    const parameters = pathGlob === undefined ? [] : [pathGlob];
    if (match) { where.push(`(id IN (SELECT rowid FROM search WHERE search MATCH ?)${ignoreCase ? ' OR nonascii=1' : ''})`); parameters.push(match); }
    const before = { bytes: vfs.bytes, requests: vfs.requests }, started = performance.now(), results = [];
    let scanned = 0, complete = true, reason;
    vfs.error = undefined; vfs.budget = before.bytes + maxBytes; vfs.signal = signal;
    try {
      for await (const stmt of sqlite.statements(db, `SELECT path,oid,body FROM source WHERE ${where.join(' AND ')} ORDER BY path`)) {
        sqlite.bind_collection(stmt, parameters);
        while (await sqlite.step(stmt) === SQLite.SQLITE_ROW) {
          if (signal?.aborted) throw Error('Search cancelled.');
          if (scanned === maxFiles) { complete = false; reason = 'file-budget'; break; }
          scanned++;
          const [path, oid, text] = sqlite.row(stmt), lines = text ? text.split('\n') : [];
          if (text.endsWith('\n')) lines.pop(); // No phantom line after a final LF.
          for (let i = 0; i < lines.length; i++) {
            const line = lines[i].endsWith('\r') ? lines[i].slice(0, -1) : lines[i];
            const matches = compiled ? compiled.matcher(line).find() : (ignoreCase ? line.toLowerCase().includes(query.toLowerCase()) : line.includes(query));
            if (!matches) continue;
            if (results.length === limit) { complete = false; reason = 'result-limit'; break; }
            results.push({ path, oid, line: i + 1, text: line.slice(0, 2000), context: lines.slice(Math.max(0, i - context), i + context + 1).map(s => s.slice(0, 2000)), contextStart: Math.max(0, i - context) + 1 });
          }
          if (!complete) break;
        }
      }
    } catch (error) {
      complete = false; reason = (vfs.error ?? error).message;
    } finally { vfs.signal = undefined; }
    return { commit: manifest.commit, results, complete, reason, coverage: { files: manifest.files, excluded: manifest.skipped.length },
      plan: indexed ? 'trigram' : 'bounded-scan', scanned, bytes: vfs.bytes - before.bytes, requests: vfs.requests - before.requests, ms: performance.now() - started };
  }
  return {
    search(options) { const next = queue.then(() => run(options)); queue = next.catch(() => {}); return next; },
    stats: () => ({ bytes: vfs.bytes, requests: vfs.requests, cachedBytes: vfs.cachedBytes }),
    async close() { await queue; await sqlite.close(db); vfs.cache.clear(); }
  };
}
