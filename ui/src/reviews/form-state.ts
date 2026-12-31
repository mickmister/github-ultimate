import type { Answers } from '../../../src/protocol';

export type FormState = { answers: Answers; intent: 'discussion' | 'approved-next-steps'; step: number };
