import type { StorageOutcome } from './storage-outcome-contract';

export class StorageOutcomeError extends Error {
  constructor(public readonly outcome: StorageOutcome['outcome'], message: string) { super(message); }
}

/** Strict version-1 wire projection, without pulling schema machinery into diagnostics. */
export function storageReplyError(message: unknown, metadata: unknown, eligible: boolean): Error {
  const text = typeof message === 'string' ? message : 'Host request failed.';

  if (eligible && metadata !== null && typeof metadata === 'object' && !Array.isArray(metadata)) {
    const value = metadata as Record<string, unknown>;
    const keys = Object.keys(value);

    if (keys.length === 2 && keys.includes('version') && keys.includes('outcome') && value.version === 1 &&
        (value.outcome === 'conflict' || value.outcome === 'denied' || value.outcome === 'uncertain')) {
      return new StorageOutcomeError(value.outcome, text);
    }
  }

  return new Error(text);
}
