import { test } from 'node:test';
import assert from 'node:assert/strict';
import { InitialScene } from '../src/review-pilot/initial-scene.ts';

void test('local initialization survives connection discovery without acquiring remote authority', () => {
  const owner = new InitialScene();
  const id = owner.begin('board-a');

  // Connection/profile changes intentionally do not invalidate local content.
  assert.equal(owner.accept(id, 'board-a'), true);
  assert.equal(owner.accept(id, 'board-a'), false);
});
void test('late delivery cannot consume a newer load or cross a board boundary', () => {
  const owner = new InitialScene();
  const old = owner.begin('board-a');
  const current = owner.begin('board-b');

  assert.equal(owner.accept(old, 'board-a'), false);
  assert.equal(owner.accept(current, 'board-a'), false);
  assert.equal(owner.accept(current, 'board-b'), true);
});
void test('callback during rejected preparation remains available, then acknowledges once', async () => {
  const owner = new InitialScene(), id = owner.begin('board-a');
  const settle = owner.prepare();
  let returned = false;
  const callback = owner.publish(id, 'board-a', () => { returned = true;

    return true; });

  await Promise.resolve();
  assert.equal(returned, false);
  settle(false);
  assert.equal(await callback, true);
  assert.equal(owner.accept(id, 'board-a'), false);
});
void test('successful replacement rejects pending snapshot; cancellation cannot resurrect it', async () => {
  const owner = new InitialScene(), id = owner.begin('board-a');
  const settle = owner.prepare(), callback = owner.publish(id, 'board-a', () => true);

  settle(true); settle(false);
  assert.equal(await callback, false);
});
void test('overlapping preparation waits for all owners and rejection never consumes a newer load', async () => {
  const owner = new InitialScene(), id = owner.begin('board-a');
  const first = owner.prepare(), second = owner.prepare();
  const callback = owner.publish(id, 'board-a', () => true);

  first(false);
  const next = owner.begin('board-b');

  second(true);
  assert.equal(await callback, false);
  assert.equal(owner.accept(next, 'board-b'), true);
});
void test('load begun during preparation waits for the pending operation too', async () => {
  const owner = new InitialScene();
  const settle = owner.prepare();
  const id = owner.begin('board-a');
  let published = false;
  const callback = owner.publish(id, 'board-a', () => { published = true;

    return true; });

  await Promise.resolve();
  assert.equal(published, false);
  settle(false);
  assert.equal(await callback, true);
});
void test('local edit while restoration is pending rejects the held initial snapshot', async () => {
  const owner = new InitialScene(), id = owner.begin('board-a');
  const settle = owner.prepare(), callback = owner.publish(id, 'board-a', () => true);

  owner.invalidate(); settle(false);
  assert.equal(await callback, false);
});

for (const cause of ['local scene edit', 'incoming restoration', 'board selection']) {
  void test(`${cause} invalidates delayed initial delivery`, () => {
    const owner = new InitialScene();
    const id = owner.begin('board-a');

    owner.invalidate();
    assert.equal(owner.accept(id, 'board-a'), false);
    const next = owner.begin('board-a');

    assert.equal(owner.accept(id, 'board-a'), false);
    assert.equal(owner.accept(next, 'board-a'), true);
  });
}
