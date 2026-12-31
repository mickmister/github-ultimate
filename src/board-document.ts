import { z } from 'zod';
import { discussionContextSchema } from './discussion-protocol';
import { imageSourceSchema } from '../hosted/discussion-images';

// Portable references contain logical storage identity, never device profile IDs,
// epochs, credentials, executable authority or transcript/pixel checkpoints.
const identity = z.string().min(1).max(2048);

export const portableDestinationSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('new'), creationId: identity }).strict(),
  z.object({ kind: z.literal('existing'), storage: identity, sessionId: identity }).strict(),
]);
export const portableDraftSchema = z.object({ text: z.string().max(128 * 1024), contexts: z.array(discussionContextSchema).max(100), destination: portableDestinationSchema, revision: z.number().int().nonnegative() }).strict();
export const boardDocumentSchema = z.object({
  version: z.literal(2), scene: z.string().max(4 * 1024 * 1024),
  chatStorage: identity, sourceStorage: identity,
  sources: z.array(imageSourceSchema).max(1000),
  draft: portableDraftSchema, failed: portableDraftSchema.optional(),
  creations: z.array(z.object({ creationId: identity, storage: identity, sessionId: identity }).strict()).max(1000),
  links: z.array(z.object({ context: discussionContextSchema, storage: identity, sessionId: identity, reference: z.string().max(2048) }).strict()).max(1000),
}).strict();
export type BoardDocument = z.infer<typeof boardDocumentSchema>;
export type PortableDraft = z.infer<typeof portableDraftSchema>;
