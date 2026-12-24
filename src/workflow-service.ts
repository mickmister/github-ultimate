// Privileged broker configuration. This value is compiled into the extension /
// native host by its operator, never read from a page, URL, model or message.
import { z } from 'zod';
import type { CanonicalWorkflowConnection } from './workflow-canonical';

declare const WORKFLOW_SERVICE_CONFIG: string | undefined;
// Expo statically substitutes EXPO_PUBLIC_* at native build time; not page data.
declare const process: { env: { EXPO_PUBLIC_WORKFLOW_SERVICE_CONFIG?: string } };
const repository = z.string().regex(/^[\w.-]+\/[\w.-]+$/);

export const workflowServiceConfig = z.strictObject({
  endpoint: z.string().url().refine(value => { const u = new URL(value);

    return u.protocol === 'https:' && !u.username && !u.password && !u.search && !u.hash && u.pathname === '/v1/workflow'; }, 'Exact HTTPS workflow endpoint required'),
  repository, workspace: z.string().min(1).max(160), appId: z.number().int().positive(), installationId: z.number().int().positive(),
  members: z.array(z.number().int().positive()).min(1),
  source: z.strictObject({ member: z.string().min(1), repository, branch: z.string().min(1) }),
});
export type WorkflowServiceConfig = z.infer<typeof workflowServiceConfig>;

export function configuredWorkflowService(): WorkflowServiceConfig | undefined {
  const value = typeof WORKFLOW_SERVICE_CONFIG === 'undefined' ? (typeof process === 'undefined' ? undefined : process.env.EXPO_PUBLIC_WORKFLOW_SERVICE_CONFIG) : WORKFLOW_SERVICE_CONFIG;

  return value ? workflowServiceConfig.parse(JSON.parse(value)) : undefined;
}

export function createWorkflowService(config: WorkflowServiceConfig, fetcher: typeof fetch = fetch): CanonicalWorkflowConnection {
  const policy = workflowServiceConfig.parse(config);

  return { repository: policy.repository, policy,
    async invoke(request, principal, signal, token) {
      if (request.workspace !== policy.workspace || request.installationId !== policy.installationId || !policy.members.includes(request.userId)
        || principal.workspace !== policy.workspace || !token || !/^(?:ghu_[A-Za-z0-9_]+|github_pat_[A-Za-z0-9_]+|ghp_[A-Za-z0-9]+)$/.test(token)) throw Error('Workflow configured authority denied');

      const response = await fetcher(policy.endpoint, { method: 'POST', redirect: 'error', credentials: 'omit', cache: 'no-store', signal,
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ tool: request.tool, workspace: policy.workspace, installationId: policy.installationId, input: request.input }) });

      if (!response.ok) throw Error('Workflow denied or transport uncertain; retry same logical key only');

      const text = await response.text();

      if (text.length > 1024 * 1024) throw Error('Workflow response exceeds bound');

      return JSON.parse(text);
    },
  };
}

export function productionWorkflowService(fetcher: typeof fetch = fetch) {
  const config = configuredWorkflowService();

  return config && createWorkflowService(config, fetcher);
}
