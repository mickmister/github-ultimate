// Browser-safe projection of the pinned candidate's sole devframe definitions.
// No runtime, record storage or credentials may be imported here.
import { definitions, invoke, type Invocation, type ToolName } from '@mickmister/workflow-tools/definitions';
import { z } from 'zod';

export const canonicalWorkflowTools = ['workflow_list', 'workflow_describe', 'workflow_validate', 'workflow_run', 'workflow_status', 'workflow_evidence'] as const satisfies readonly ToolName[];
export type CanonicalWorkflowTool = typeof canonicalWorkflowTools[number];
export const canonicalWorkflowRequest = z.strictObject({
  operation: z.literal('workflowCapability'), id: z.string().uuid(), installationId: z.number().int().positive(),
  userId: z.number().int().positive(), workspace: z.string().min(1).max(160),
  tool: z.enum(canonicalWorkflowTools), input: z.record(z.string(), z.unknown()),
});
export type CanonicalWorkflowRequest = z.infer<typeof canonicalWorkflowRequest>;
export type VerifiedWorkflowUser = {
  actor: string; installationId: number; repository: string; workspace: string;
  role: 'write' | 'maintain' | 'admin'; actions: 'write';
};
// Configured by the trusted broker host, never selected by message arguments.
// The remote service must verify the App USER identity again at its boundary;
// this browser-side assertion is not a transferable authentication credential.
export type CanonicalWorkflowConnection = {
  repository: string;
  policy?: import('./workflow-service').WorkflowServiceConfig;
  invoke(request: CanonicalWorkflowRequest, principal: VerifiedWorkflowUser, signal: AbortSignal, token?: string): Promise<unknown>;
};

export async function invokeCanonicalWorkflow(request: CanonicalWorkflowRequest, principal: VerifiedWorkflowUser,
  service: CanonicalWorkflowConnection, signal: AbortSignal, token?: string) {
  if (principal.actor !== `github:${request.userId}` || principal.installationId !== request.installationId
    || principal.workspace !== request.workspace || principal.repository !== service.repository
    || !['write', 'maintain', 'admin'].includes(principal.role) || principal.actions !== 'write') throw Error('Workflow principal mismatch');

  const context: Invocation = { actor: principal.actor, callId: crypto.randomUUID(), signal,
    async authorize(tool, input) {
      if (!canonicalWorkflowTools.includes(tool as CanonicalWorkflowTool) || input.workspace !== undefined && input.workspace !== principal.workspace)
        throw Error('Workflow capability outside workspace scope');
    },
    services: Object.fromEntries(canonicalWorkflowTools.map(name => [name, (input: Record<string, unknown>) => service.invoke({ ...request, tool: name, input }, principal, signal, token)])),
  };

  return invoke(context, request.tool, request.input);
}

export const canonicalWorkflowDefinitions = definitions.filter(definition => canonicalWorkflowTools.includes(definition.name as CanonicalWorkflowTool));
