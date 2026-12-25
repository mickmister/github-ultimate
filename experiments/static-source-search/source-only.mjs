// Same-matcher SOURCE-ONLY aggregate control, not the deployed GitHub path.
import { RE2JS } from 're2js';
import { lineMatches, sourceResult } from './reader.mjs';

export async function aggregateSearch(bytes, options) {
  const rows = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));

  if (!Array.isArray(rows) || rows.length > 10000) throw Error('Invalid aggregate.');

  const { query, regex = false, ignoreCase = false, pathGlob, context = 1, limit = 100 } = options;
  const compiled = regex ? RE2JS.compile(query, ignoreCase ? RE2JS.CASE_INSENSITIVE : 0) : undefined;

  // Benchmark paths use exact paths only; refuse ambiguous control semantics.
  if (pathGlob && /[*?\[\]]/.test(pathGlob)) throw Error('Aggregate control requires an exact path.');

  const results = []; let scanned = 0, sourceBytes = 0;
  const encoder = new TextEncoder();
  const seen = new Set();

  // Count validation cost, even for selective queries.
  for (const row of rows) {
    if (!row || typeof row.path !== 'string' || !row.path || row.path.startsWith('/') || row.path.split('/').some(p => p === '.' || p === '..') || /[\x00-\x1f\x7f]/.test(row.path) || encoder.encode(row.path).length > 1024 || seen.has(row.path) || !/^[a-f0-9]{40}$/.test(row.oid) || typeof row.body !== 'string' || row.body.includes('\0') || encoder.encode(row.body).length > 1000000) throw Error('Invalid aggregate row.');

    seen.add(row.path); sourceBytes += encoder.encode(row.body).length;
  }

  if (sourceBytes > 16 * 1024 * 1024) throw Error('Aggregate source budget.');

  for (const { path, oid, body } of rows.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0)) {
    if (pathGlob && pathGlob !== path) continue;

    scanned++;
    const lines = body ? body.split('\n') : [];

    if (body.endsWith('\n')) lines.pop();

    for (let i = 0; i < lines.length; i++) {
      if (!lineMatches(lines[i].replace(/\r$/, ''), query, ignoreCase, compiled)) continue;

      if (results.length === limit) return { results, complete: false, reason: 'result-limit', scanned };

      results.push(sourceResult(path, oid, lines, i, context));
    }
  }

  return { results, complete: true, scanned };
}
