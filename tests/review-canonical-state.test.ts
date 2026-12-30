import { expect, test } from 'vitest';
import { canonicalState, memberConflict } from '../ui/src/reviews/canonical-state';
import type { FormState } from '../ui/src/reviews/form-content';

const state = (answers = {}, intent: FormState['intent'] = 'discussion', step = 0): FormState => ({ answers, intent, step });

test('canonical comparison ignores cursor and answer key order but retains consent', () => {
  expect(canonicalState(state({ a: true, b: 'note' }, 'discussion', 3))).toBe(canonicalState(state({ b: 'note', a: true })));
  expect(canonicalState(state({}, 'approved-next-steps'))).not.toBe(canonicalState(state()));
});

test('three-way member comparison distinguishes local-only, remote-only, convergence and overlap', () => {
  const base = canonicalState(state({ a: true }));
  const unchanged = state({ a: true });
  const changed = state({ a: false });

  expect(memberConflict(base, changed, unchanged)).toBe(false);
  expect(memberConflict(base, unchanged, changed)).toBe(false);
  expect(memberConflict(base, changed, changed)).toBe(false);
  expect(memberConflict(base, changed, state({ a: true, note: 'remote' }))).toBe(true);
  expect(memberConflict(base, changed, state({ a: true }, 'approved-next-steps'))).toBe(true);
});
