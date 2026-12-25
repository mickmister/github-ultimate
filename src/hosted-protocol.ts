import { z } from 'zod';
import { canonicalWorkflowRequest } from './workflow-canonical';
import { pageChannel } from './bridge-channels';
import { gitReadSchemas } from './git-reads';
import { workspaceNavigationSchema } from './workspace-navigation';
import { s3HostedSchemas } from './s3-protocol';
import { inferenceHostedSchemas } from './inference-protocol';
import { reviewWriteSchema } from './review-io';
import { reviewProgressSchema } from './review-progress';
import { documentCacheSchema } from './document-cache';
import { actionsReadSchema } from './actions-protocol';
import { agentSnapshotSchema } from './agent-snapshot';
import { agentGraphqlSchema, agentScope } from './agent-graphql';
import { workflowHostedSchemas } from './workflow-interface';
import { commitCiRequestSchema } from './commit-ci';

export { pageChannel, replyChannel } from './bridge-channels';

export const hostedRequestSchema = z.discriminatedUnion('operation', [
  canonicalWorkflowRequest,
  z.strictObject({ operation: z.literal('workflowScope') }),
  z.object({ operation: z.literal('instanceConfiguration') }).strict(),
  z.object({ operation: z.literal('discover') }).strict(),
  z.object({ operation: z.literal('connections') }).strict(),
  z.object({ operation: z.literal('vdConnections') }).strict(),
  z.object({ operation: z.literal('loadNavigation') }).strict(),
  z.object({ operation: z.literal('forgetNavigation') }).strict(),
  z.object({ operation: z.literal('saveNavigation'), navigation: workspaceNavigationSchema }).strict(),
  z.object({ operation: z.literal('repositories'), id: z.string().uuid() }).strict(),
  z.object({ operation: z.literal('probe'), id: z.string().uuid(), repository: z.string().regex(/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/).max(220) }).strict(),
  z.object({ operation: z.literal('agentRepositories'), id: z.string().uuid(), installationId: z.number().int().positive(), userId: z.number().int().positive() }).strict(),
  z.object({ operation: z.literal('agentProbe'), id: z.string().uuid(), installationId: z.number().int().positive(), userId: z.number().int().positive(), repository: z.string().regex(/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/).max(220) }).strict(),
  ...gitReadSchemas,
  agentSnapshotSchema,
  agentGraphqlSchema,
  z.object({ operation: z.literal('agentTree'), ...agentScope, repository: z.string().regex(/^[\w.-]+\/[\w.-]+$/).max(220), oid: z.string().regex(/^[a-f0-9]{40}$/) }).strict(),
  z.object({ operation: z.literal('agentBlob'), ...agentScope, repository: z.string().regex(/^[\w.-]+\/[\w.-]+$/).max(220), oid: z.string().regex(/^[a-f0-9]{40}$/) }).strict(),
  documentCacheSchema,
  reviewWriteSchema,
  reviewProgressSchema,
  actionsReadSchema,
  z.object({ operation: z.literal('sourceCompare'), id: z.string().uuid(), installationId: z.number().int().positive(), repository: z.string().regex(/^[\w.-]+\/[\w.-]+$/), base: z.string().regex(/^[a-f0-9]{40}$/), candidate: z.string().regex(/^[a-f0-9]{40}$/) }).strict(),
  commitCiRequestSchema,
  ...workflowHostedSchemas,
  ...s3HostedSchemas,
  ...inferenceHostedSchemas,
  z.object({ operation: z.literal('kvSnapshot') }).strict(),
  z.object({ operation: z.literal('kvClear') }).strict(),
  z.object({ operation: z.literal('kvSet'), key: z.string().max(256), value: z.string().max(4096) }).strict(),
  z.object({ operation: z.literal('kvRemove'), key: z.string().max(256) }).strict(),
]);
export type HostedRequest = z.infer<typeof hostedRequestSchema>;
export const pageEnvelopeSchema = z.object({ channel: z.literal(pageChannel), version: z.literal(1), requestId: z.string().uuid(), request: z.unknown() }).strict();
export const pageMessageSchema = pageEnvelopeSchema.extend({ request: hostedRequestSchema });

export function trustedOrigin(input: string): string {
  const url = new URL(input);

  if (url.username || url.password || url.origin === 'null' || (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname)))) {
    throw new Error('Use an HTTPS origin (or HTTP loopback for local development).');
  }

  if (url.pathname !== '/' || url.search || url.hash) throw new Error('Enter only the origin; configure the subpath separately.');

  return url.origin;
}

// Browser match patterns cover all ports; the broker's actual grant still
// compares the full origin including the port on every request.
export function originPattern(origin: string): string {
  const url = new URL(trustedOrigin(origin));

  return `${url.protocol}//${url.hostname}/*`;
}

export type HostedConnection = { id: string; name: string; authType?: 'pat'; appId?: number; user?: { login: string; id: number }; installation?: { id: number; account: string; kind?: 'pat-account' } };
