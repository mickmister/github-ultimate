import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AsyncCache } from '../src/chat/async-cache.ts';

void test('hydration is mandatory and preserves draft/selection before controller starts', async () => {
  let release!: (value: string) => void;
  const cache = new AsyncCache({ getItem: () => new Promise(resolve => { release = resolve; }), setItem: async () => {}, removeItem: async () => {} }, ['cache']);

  assert.throws(() => cache.getItem('cache'), /hydrated/);
  const ready = cache.hydrate();

  release('{"draft":"retained","selected":"checkpoint"}'); await ready;
  assert.equal(cache.getItem('cache'), '{"draft":"retained","selected":"checkpoint"}');
});
void test('writes and removals are serialized; drain reports failures without unhandled rejections', async () => {
  const writes: string[] = [];
  const cache = new AsyncCache({ getItem: async () => null, setItem: async (_key, value) => { await new Promise(resolve => setTimeout(resolve, 2)); writes.push(value); }, removeItem: async () => { writes.push('removed'); } }, ['cache']);

  await cache.hydrate(); cache.setItem('cache', 'first'); cache.setItem('cache', 'second'); cache.removeItem('cache'); await cache.drain();
  assert.deepEqual(writes, ['first', 'removed']); assert.equal(cache.getItem('cache'), null);
  const failing = new AsyncCache({ getItem: async () => null, setItem: async () => { throw Error('disk'); }, removeItem: async () => {} }, ['cache']);

  await failing.hydrate(); failing.setItem('cache', 'draft'); await assert.rejects(failing.drain(), /write failed/);
  assert.throws(() => failing.setItem('cache', 'again'), /write failed/);
});
void test('1000 stalled updates coalesce; deletion barriers, background drain and notified failure recovery stay ordered', async () => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const writes: string[] = []; let fail = false; const notices: Error[] = [];
  const cache = new AsyncCache({ getItem: async () => null, setItem: async (_key, value) => { await gate;

      if (fail) throw Error('disk');

      writes.push(value); }, removeItem: async () => { writes.push('removed'); } }, ['cache'], error => notices.push(error));

  await cache.hydrate(); cache.setItem('cache', 'initial');
  for (let i = 0; i < 1000; i++) cache.setItem('cache', String(i));
  cache.removeItem('cache'); cache.setItem('cache', 'latest');
  let drained = false; const backgroundFlush = cache.drain().then(() => { drained = true; });

  await Promise.resolve(); assert.equal(drained, false); release(); await backgroundFlush;
  assert.deepEqual(writes, ['initial', 'removed', 'latest']);
  fail = true; cache.setItem('cache', 'recover'); await assert.rejects(cache.drain(), /write failed/); assert.equal(notices.length, 1);
  fail = false; await cache.retry(); assert.equal(writes.at(-1), 'recover'); assert.equal(cache.getItem('cache'), 'recover');
  assert.throws(() => cache.setItem('credential', 'secret'), /Unsupported/);
});
void test('hydration failure and cache budgets fail closed', async () => {
  const cache = new AsyncCache({ getItem: async () => { throw Error('locked'); }, setItem: async () => {}, removeItem: async () => {} }, ['cache']);

  await assert.rejects(cache.hydrate(), /locked/); assert.throws(() => cache.getItem('cache'));
  const bounded = new AsyncCache({ getItem: async () => null, setItem: async () => {}, removeItem: async () => {} }, ['cache']);

  await bounded.hydrate(); assert.throws(() => bounded.setItem('cache', 'x'.repeat(262145)), /budget/); assert.throws(() => bounded.setItem('secret', 'key'), /Unsupported/);
});
