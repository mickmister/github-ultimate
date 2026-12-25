import { expect, test } from 'vitest';
import 'fake-indexeddb/auto';
import { IndexedSourceObjectStore, SourceObjectCache, type SourceObjectStore } from '../src/source-object-cache';
import { searchSource } from '../src/source-search';
import { gitObject } from '../src/scratch';

const bytes = (text: string) => new TextEncoder().encode(text);
const pattern = { query: 'needle', regex: false, ignoreCase: true, limit: 100 };

test('durable raw objects deduplicate by OID, survive a new cache instance, and cannot cross authorization partitions', async () => {
  const store = new IndexedSourceObjectStore(crypto.randomUUID()), first = new SourceObjectCache(store), text = 'Needle 🌴\r\nlast', oid = gitObject('blob', text);

  await first.put('account/repository/workspace', oid, bytes(text));
  expect(await first.search('account/repository/workspace', oid, bytes(text).length, pattern)).toMatchObject({ matches: [{ line: 1, text: 'Needle 🌴' }], tier: 'memory' });
  const restored = new SourceObjectCache(store);

  expect(await restored.read('account/repository/workspace', oid, bytes(text).length)).toEqual({ text, tier: 'disk' });
  expect(await restored.read('other-account/repository/workspace', oid, bytes(text).length)).toBeUndefined();
  await expect(restored.read('account/repository/workspace', oid, 1)).rejects.toThrow('size');
  await expect(first.put('account/repository/workspace', oid, bytes('changed'))).rejects.toThrow('integrity');
});

test('LRU memory and disk eviction remain bounded while active objects can be restored', async () => {
  const store = new IndexedSourceObjectStore(crypto.randomUUID(), 8, 2), cache = new SourceObjectCache(store, 12);

  const put = async (text: string) => { const oid = gitObject('blob', text);

    await cache.put('partition', oid, bytes(text));

    return oid; };

  const a = await put('aaaa'), b = await put('bbbb');

  expect(cache.status()).toMatchObject({ residentBytes: 12, residentObjects: 1 });
  expect((await cache.read('partition', a, 4))?.tier).toBe('disk');
  const c = await put('cccc');
  const restored = new SourceObjectCache(store);

  expect(await restored.read('partition', b, 4)).toBeUndefined();
  expect((await restored.read('partition', a, 4))?.text).toBe('aaaa');
  expect((await restored.read('partition', c, 4))?.text).toBe('cccc');
});

test('quota failures keep current source usable and report persistence failure', async () => {
  const store: SourceObjectStore = { get: async () => { throw Error('unavailable'); }, put: async () => { throw Error('quota'); } };
  const cache = new SourceObjectCache(store), text = 'needle', oid = gitObject('blob', text);

  await cache.put('partition', oid, bytes(text));
  expect(cache.status().persistenceError).toContain('storage unavailable');
  expect((await cache.search('partition', oid, text.length, pattern))?.matches).toHaveLength(1);
});

test('RE2 and literal matching preserve punctuation, line numbers, CRLF and bounded output', () => {
  const source = 'a.b\r\naxb\n🌴needle\nneedle\n';

  expect(searchSource(source, { ...pattern, query: 'a.b' }).matches).toEqual([{ line: 1, text: 'a.b' }]);
  expect(searchSource(source, { ...pattern, query: '^a.b$', regex: true }).matches.map(match => match.line)).toEqual([1, 2]);
  expect(searchSource(source, { ...pattern, query: '^', regex: true, limit: 2 })).toMatchObject({ matches: [{ line: 1 }, { line: 2 }], truncated: true });
  expect(searchSource(source, { ...pattern, query: 'NEEDLE', ignoreCase: false }).matches).toEqual([]);
  expect(searchSource('', { ...pattern, query: '^', regex: true }).matches).toEqual([]);
  expect(searchSource('x\n', { ...pattern, query: '^', regex: true }).matches).toEqual([{ line: 1, text: 'x' }]);
  expect(() => searchSource(source, { ...pattern, query: '(?=x)', regex: true })).toThrow();
  expect(searchSource('x'.repeat(1_000_000) + '!', { ...pattern, query: '(x+)+$', regex: true }).matches).toEqual([]);
});
