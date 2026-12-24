import { z } from 'zod';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import type { WorkflowObservation } from './workflow-interface';

export const workflowNoticeSchema = z.object({ id: z.string().max(1000), executionReference: z.string().uuid(), runId: z.number().int().positive(), attempt: z.number().int().positive(),
  kind: z.enum(['finished', 'review']), text: z.string().max(500), createdAt: z.string().datetime(), reviewUrl: z.string().url().optional(), consumed: z.boolean().default(false) }).strict();
export type WorkflowNotice = z.infer<typeof workflowNoticeSchema>;

export function workflowNotices(value: WorkflowObservation, now = new Date().toISOString()): WorkflowNotice[] {
  if (!value.runId || !value.attempt) return [];

  const base = { executionReference: value.executionReference, runId: value.runId, attempt: value.attempt, createdAt: now, consumed: false };
  const notices: WorkflowNotice[] = [];

  if (value.executionState === 'completed') notices.push({ ...base, id: `${value.executionReference}:${value.runId}:${value.attempt}:finished`, kind: 'finished',
    text: `Workflow ${value.process} finished: ${value.conclusion ?? 'outcome unavailable'}. Delivery: ${value.result?.delivery?.status ?? value.progress?.delivery ?? 'unavailable'}.` });

  const reviewUrl = value.review?.url ?? value.progress?.reviewUrl;

  if (reviewUrl) {
    const url = new URL(reviewUrl);

    if (url.protocol !== 'https:' || url.username || url.password) throw Error('Invalid workflow review link.');

    const revision = bytesToHex(sha256(new TextEncoder().encode(reviewUrl)));

    notices.push({ ...base, id: `${value.executionReference}:${value.runId}:${value.attempt}:review:${revision}`,
      kind: 'review', text: `Review request ready for workflow ${value.process}. Next step: review the request.`, reviewUrl });
  }

  return notices;
}

export function mergeWorkflowNotices(...groups: WorkflowNotice[][]) {
  const found = new Map<string, WorkflowNotice>();

  for (const group of groups) for (const notice of group) {
    const previous = found.get(notice.id);

    found.set(notice.id, previous ? { ...previous, consumed: previous.consumed || notice.consumed } : notice);
  }

  return [...found.values()];
}
