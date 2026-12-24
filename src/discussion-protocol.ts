import { z } from 'zod';

const identity = z.string().min(1).max(2048);

export const discussionContextSchema = z.object({
  boardId: identity, objectId: identity, objectRevision: identity,
  source: z.object({ imageId: identity, revision: identity }).strict().optional(),
  region: z.object({ id: identity, revision: identity, x: z.number().finite().nonnegative(), y: z.number().finite().nonnegative(), width: z.number().finite().positive(), height: z.number().finite().positive() }).strict().optional(),
}).strict().refine(value => !value.region || !!value.source, 'Region requires exact source');
export const discussionAdmissionSchema = z.object({ scope: identity, contexts: z.array(discussionContextSchema).min(1).max(100) }).strict();
export type DiscussionAdmission = z.infer<typeof discussionAdmissionSchema>;
export type DiscussionContext = z.infer<typeof discussionContextSchema>;
