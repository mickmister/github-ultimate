import { workflowDeliverySchema } from '../src/workflow-interface';
import { z } from 'zod';
export const workflowIntentSchema = workflowDeliverySchema.pick({ digest: true, workspace: true, thread: true, process: true, userId: true, installationId: true }).extend({ storageRepository: z.string().regex(/^[\w.-]+\/[\w.-]+$/) });
export type WorkflowIntent = z.infer<typeof workflowIntentSchema>;
