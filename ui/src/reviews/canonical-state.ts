import type { FormState } from './form-content';

// Answers are JSON protocol data. Object key order and the presentation cursor
// are not edits; answer array order and explicit approval consent are meaningful.
export function canonicalState(state?: FormState): string {
  const ordered = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(ordered);

    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [key, ordered(item)]));

    return value;
  };

  return JSON.stringify(ordered({ answers: state?.answers ?? {}, intent: state?.intent ?? 'discussion' }));
}

export function memberConflict(baseline: string, local: FormState, remote: FormState): boolean {
  const ours = canonicalState(local);
  const theirs = canonicalState(remote);

  return ours !== baseline && theirs !== baseline && ours !== theirs;
}
