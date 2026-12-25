import { isConditionalStorageOperation } from './storage-outcome-contract';
import { storageOutcomeReply } from './storage-outcome-reply';

/** Extension reply contract: legacy text plus optional narrow storage metadata. */
export function hostedFailureReply(error: unknown, operation: unknown, exposeMessage: boolean, hosted: boolean) {
  return {
    ok: false as const,
    ...(hosted && isConditionalStorageOperation(operation) ? storageOutcomeReply(error) : {}),
    error: exposeMessage && error instanceof Error ? error.message : 'Invalid request, response or unavailable credential storage. Retry or reconnect.',
  };
}
