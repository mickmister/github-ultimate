import { S3ConditionalError } from './connection-errors';
import type { StorageOutcome } from './storage-outcome-contract';

/** Only the privileged broker's deliberate error type can assert certainty. */
export function storageOutcomeReply(error: unknown): { storageOutcome?: StorageOutcome } {
  if (!(error instanceof S3ConditionalError)) return {};

  // Keep this shared serializer dependency-light; incoming wire metadata still
  // uses the strict storageOutcomeSchema. Never copy properties from the error.
  const outcome = error.outcome;

  return outcome === 'conflict' || outcome === 'denied' || outcome === 'uncertain'
    ? { storageOutcome: { version: 1, outcome } } : {};
}
