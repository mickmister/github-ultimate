import { z } from 'zod';

/** Versioned, non-sensitive rejection metadata. Never serialize arbitrary errors. */
export const storageOutcomeSchema = z.object({
  version: z.literal(1),
  outcome: z.enum(['conflict', 'denied', 'uncertain']),
}).strict();
export { storageOutcomeCapability, isConditionalStorageOperation, StorageOutcomeError, storageReplyError, type StorageOutcome } from './storage-outcome-contract';
