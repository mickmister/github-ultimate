import init from '@journeyapps/wa-sqlite/dist/wa-sqlite-async.mjs';
import * as SQLite from '@journeyapps/wa-sqlite';
import { FacadeVFS } from '@journeyapps/wa-sqlite/src/FacadeVFS.js';
import { RE2JS } from 're2js';

const hex = bytes => [...bytes].map(x => x.toString(16).padStart(2, '0')).join('');
const fold = text => text.replace(/[A-Z]/g, x => x.toLowerCase());
const phrase = text => '"' + text.replaceAll('"', '""') + '"';

/** Inject this transport from a trusted S3 host; never pass credentials to agent code. */
export function httpRangeTransport(url, fetcher = fetch, expectedSize) {
  return async (start, end, signal) => {
    if (![start, end].every(Number.isSafeInteger) || start < 0 || end <= start || end - start > 256 * 1024 || expectedSize !== undefined && end > expectedSize) throw Error('Invalid range.');
    const deadline = AbortSignal.timeout(10000);
    const response = await fetcher(url, { headers: { Range: `bytes=${start}-${end - 1}` }, signal: signal ? AbortSignal.any([signal, deadline]) : deadline });
    const contentRange = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(response.headers.get('Content-Range') ?? '');
    if (response.status !== 206 || !contentRange || Number(contentRange[1]) !== start || Number(contentRange[2]) !== end - 1 || !Number.isSafeInteger(Number(contentRange[3])) || Number(contentRange[3]) < end || expectedSize !== undefined && Number(contentRange[3]) !== expectedSize || response.headers.has('Content-Encoding') && response.headers.get('Content-Encoding') !== 'identity') {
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
          this.signal?.throwIfAborted();
          if (!(data instanceof Uint8Array)) throw Error('Invalid index range bytes.');
          this.bytes += data.length;
          if (data.length !== stop - start || hex(new Uint8Array(await crypto.subtle.digest('SHA-256', data))) !== blocks[block]) throw Error('Index block integrity mismatch.');
          this.signal?.throwIfAborted();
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

export async function openSearch(manifest, readRange, { wasmBinary, cacheBytes = 8 * 1024 * 1024, signal, expected, manifestBytes } = {}) {
  const encoder = new TextEncoder();
  const pathValid = p => typeof p === 'string' && p.length > 0 && encoder.encode(p).length <= 1024 && !p.startsWith('/') && !/[\x00-\x1f\x7f]/.test(p) && !p.split('/').some(s => s === '.' || s === '..');
  if (!manifest || Object.keys(manifest).sort().join(',') !== 'blockSize,blocks,bytes,commit,database,files,format,skipped,sourceBytes' || manifest.format !== 'static-source-sqlite-v1' || !/^[a-f0-9]{40}$/.test(manifest.commit) || manifest.database !== 'source.sqlite' ||
      !Number.isSafeInteger(manifest.bytes) || manifest.bytes < 4096 || manifest.bytes > 64 * 1024 * 1024 || manifest.blockSize !== 32768 ||
      !Array.isArray(manifest.blocks) || manifest.blocks.length > 2048 || manifest.blocks.length !== Math.ceil(manifest.bytes / manifest.blockSize) || manifest.blocks.some(h => typeof h !== 'string' || !/^[a-f0-9]{64}$/.test(h)) ||
      !Number.isSafeInteger(manifest.files) || manifest.files < 0 || !Number.isSafeInteger(manifest.sourceBytes) || manifest.sourceBytes < 0 || manifest.sourceBytes > manifest.files * 1000000 || !Array.isArray(manifest.skipped) || manifest.files + manifest.skipped.length > 10000 || manifest.skipped.some(s => !s || Object.keys(s).sort().join(',') !== 'path,reason' || !pathValid(s.path) || !['not-regular-blob', 'prototype-corpus-policy', 'over-1MB', 'not-utf8-text'].includes(s.reason)) || new Set(manifest.skipped.map(s => s.path)).size !== manifest.skipped.length || encoder.encode(JSON.stringify(manifest)).length > 2 * 1024 * 1024) throw Error('Invalid search manifest.');
  if (!Number.isSafeInteger(cacheBytes) || cacheBytes < 0 || cacheBytes > 8 * 1024 * 1024 || typeof readRange !== 'function') throw Error('Invalid reader options.');
  // Optional only for the historical loopback oracle. Trusted hosts MUST supply
  // the independently pinned identity; never learn it from the manifest itself.
  if (expected && (typeof expected.repository !== 'string' || !expected.repository || expected.commit !== manifest.commit || expected.database !== manifest.database || expected.bytes !== manifest.bytes || !/^[a-f0-9]{64}$/.test(expected.manifestDigest) || !(manifestBytes instanceof Uint8Array) || manifestBytes.length > 2 * 1024 * 1024 || hex(new Uint8Array(await crypto.subtle.digest('SHA-256', manifestBytes))) !== expected.manifestDigest || JSON.stringify(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(manifestBytes))) !== JSON.stringify(manifest))) throw Error('Search identity mismatch.');
  manifest = structuredClone(manifest);
  signal?.throwIfAborted();
  const module = await init(wasmBinary ? { wasmBinary } : { locateFile: () => new URL('./sqlite.wasm', import.meta.url).href });
  const sqlite = SQLite.Factory(module), vfs = new RangeVFS(module, manifest, readRange, cacheBytes);
  await vfs.isReady(); sqlite.vfs_register(vfs, false);
  // Opening itself is bounded as well as individual searches.
  vfs.budget = 4 * 1024 * 1024;
  vfs.signal = signal;
  let db;
  try {
    signal?.throwIfAborted();
    db = await sqlite.open_v2('source.sqlite', SQLite.SQLITE_OPEN_READONLY, vfs.name);
    await sqlite.exec(db, 'PRAGMA query_only=ON; PRAGMA temp_store=MEMORY; PRAGMA cache_size=-1024');
    // Reconcile actual rows, not a summary table repeating manifest claims.
    // Limit before materializing each body, bound row/work/time, and charge all
    // reads against the SAME 4MiB opening budget. Large layouts fail closed.
    let files = 0, sourceBytes = 0;
    const paths = new Set(manifest.skipped.map(s => s.path)), started = performance.now();
    for await (const stmt of sqlite.statements(db, `SELECT path,oid,typeof(body),length(CAST(body AS BLOB)),CASE WHEN typeof(body)='text' AND length(CAST(body AS BLOB)) <= 1000000 THEN body ELSE NULL END,nonascii FROM source LIMIT 10001`)) {
      while (await sqlite.step(stmt) === SQLite.SQLITE_ROW) {
        signal?.throwIfAborted();
        const [path, oid, type, bytes, body, nonascii] = sqlite.row(stmt);
        if (++files > manifest.files || files + manifest.skipped.length > 10000 || performance.now() - started > 30000 || !pathValid(path) || paths.has(path) || typeof oid !== 'string' || !/^[a-f0-9]{40}$/.test(oid) || type !== 'text' || typeof body !== 'string' || body.includes('\0') || !Number.isSafeInteger(bytes) || bytes < 0 || bytes > 1000000 || encoder.encode(body).length !== bytes || nonascii !== Number(/[^\x00-\x7f]/.test(body))) throw Error('Search database invariants mismatch.');
        paths.add(path); sourceBytes += bytes;
        if (sourceBytes > manifest.sourceBytes || sourceBytes > 16 * 1024 * 1024) throw Error('Search database invariants mismatch or opening source budget exhausted.');
      }
    }
    if (files !== manifest.files || sourceBytes !== manifest.sourceBytes) throw Error('Search database coverage mismatch.');
    signal?.throwIfAborted();
  } catch (error) {
    if (db !== undefined) await sqlite.close(db).catch(() => {});
    vfs.cache.clear(); vfs.cachedBytes = 0; vfs.close(); throw vfs.error ?? error;
  } finally { vfs.signal = undefined; }
  let queue = Promise.resolve(), pending = 0, closed = false;
  async function run(options) {
    const { query, regex = false, ignoreCase = false, pathGlob, context = 1, limit = 100, maxBytes = 8 * 1024 * 1024, maxFiles = 2000, signal, fullScan = false } = options;
    if (typeof query !== 'string' || !query || query.length > 200 || query.includes('\n') || query.includes('\r') || !Number.isInteger(limit) || limit < 1 || limit > 100 || !Number.isInteger(context) || context < 0 || context > 10 ||
        !Number.isSafeInteger(maxBytes) || maxBytes < 0 || maxBytes > 64 * 1024 * 1024 || !Number.isInteger(maxFiles) || maxFiles < 1 || maxFiles > 10000 || pathGlob !== undefined && (typeof pathGlob !== 'string' || pathGlob.length > 500)) throw Error('Invalid search options.');
    if (typeof regex !== 'boolean' || typeof ignoreCase !== 'boolean' || typeof fullScan !== 'boolean') throw Error('Invalid search options.');
    signal?.throwIfAborted();
    const compiled = regex ? RE2JS.compile(query, ignoreCase ? RE2JS.CASE_INSENSITIVE : 0) : undefined;
    const literals = regex ? regexLiterals(query) : [query];
    const indexed = !fullScan && literals && literals.every(s => [...s].length >= 3 && (!ignoreCase || /^[\x00-\x7f]+$/.test(s)));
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
    let scanned = 0, sourceBytes = 0, outputBytes = 0, complete = true, reason;
    vfs.error = undefined; vfs.budget = before.bytes + maxBytes; vfs.signal = signal;
    try {
      for await (const stmt of sqlite.statements(db, `SELECT path,oid,CASE WHEN length(CAST(body AS BLOB)) <= 1048576 THEN body ELSE NULL END,length(CAST(body AS BLOB)) FROM source WHERE ${where.join(' AND ')} ORDER BY path`)) {
        sqlite.bind_collection(stmt, parameters);
        while (await sqlite.step(stmt) === SQLite.SQLITE_ROW) {
          if (signal?.aborted) throw Error('Search cancelled.');
          if (scanned === maxFiles) { complete = false; reason = 'file-budget'; break; }
          scanned++;
          const [path, oid, text, bodyBytes] = sqlite.row(stmt);
          if (!pathValid(path) || !/^[a-f0-9]{40}$/.test(oid) || typeof text !== 'string' || text.includes('\0') || !Number.isSafeInteger(bodyBytes) || bodyBytes < 0 || bodyBytes > 1000000 || encoder.encode(text).length !== bodyBytes) { complete = false; reason = 'invalid-source-row'; break; }
          sourceBytes += bodyBytes;
          if (sourceBytes > 16 * 1024 * 1024) { complete = false; reason = 'source-budget'; break; }
          const lines = text ? text.split('\n') : [];
          if (text.endsWith('\n')) lines.pop(); // No phantom line after a final LF.
          for (let i = 0; i < lines.length; i++) {
            signal?.throwIfAborted();
            if (performance.now() - started > 30000) { complete = false; reason = 'deadline'; break; }
            const line = lines[i].endsWith('\r') ? lines[i].slice(0, -1) : lines[i];
            const matches = compiled ? compiled.matcher(line).find() : (ignoreCase ? line.toLowerCase().includes(query.toLowerCase()) : line.includes(query));
            if (!matches) continue;
            if (results.length === limit) { complete = false; reason = 'result-limit'; break; }
            const result = { path, oid, line: i + 1, text: line.slice(0, 2000), context: lines.slice(Math.max(0, i - context), i + context + 1).map(s => s.replace(/\r$/, '').slice(0, 2000)), contextStart: Math.max(0, i - context) + 1 };
            const resultBytes = encoder.encode(JSON.stringify(result)).length + 1;
            // Reserve bounded provenance/coverage overhead as well as results.
            if (outputBytes + resultBytes > 512 * 1024 - 4096) { complete = false; reason = 'output-budget'; break; }
            results.push(result); outputBytes += resultBytes;
          }
          if (!complete) break;
        }
      }
    } catch (error) {
      complete = false; reason = signal?.aborted ? 'cancelled' : vfs.error?.message === 'Search download budget exhausted.' ? vfs.error.message : 'read-or-integrity-error';
    } finally { vfs.signal = undefined; }
    return { commit: manifest.commit, results, complete, reason, coverage: { files: manifest.files, excluded: manifest.skipped.length },
      plan: indexed ? 'trigram' : 'bounded-scan', scanned, bytes: vfs.bytes - before.bytes, requests: vfs.requests - before.requests, ms: performance.now() - started };
  }
  return {
    search(options) {
      if (closed || pending >= 2) return Promise.reject(Error(closed ? 'Reader closed.' : 'Reader busy.'));
      pending++;
      const next = queue.then(() => run(options)).finally(() => { pending--; }); queue = next.catch(() => {}); return next;
    },
    stats: () => ({ bytes: vfs.bytes, requests: vfs.requests, cachedBytes: vfs.cachedBytes, wasmBytes: module.HEAPU8.byteLength, sqliteAllocationMeasurement: 'unavailable: published i64 ABI not qualified' }),
    async close() { if (closed) return; closed = true; await queue; try { await sqlite.close(db); } finally { vfs.cache.clear(); vfs.cachedBytes = 0; vfs.close(); } }
  };
}
