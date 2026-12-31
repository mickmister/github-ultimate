/** Dependency-light wire contract for browser and broker consumers. */
export type StorageOutcome = { version: 1; outcome: 'conflict' | 'denied' | 'uncertain' };
export const storageOutcomeCapability = 's3ConditionalOutcomesV1';
export const isConditionalStorageOperation = (operation: unknown) => operation === 's3Head' || operation === 's3ConditionalUpload';
export { StorageOutcomeError, storageReplyError } from './storage-outcome-error';
