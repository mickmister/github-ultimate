import type { PiBridge } from './pi-transport';
import type { CanonicalWorkflowRequest, CanonicalWorkflowTool } from '../src/workflow-canonical';

/** UI controller transport. Same host-selected scope and canonical schemas as Pi;
 * no caller connection URL, workspace projection or bearer crosses this API. */
export function workflowActions(send: PiBridge) {
  return async (tool: CanonicalWorkflowTool, input: Record<string, unknown>) => {
    const scope = await send<Pick<CanonicalWorkflowRequest, 'id' | 'installationId' | 'userId' | 'workspace'>>({ operation: 'workflowScope' });

    return send({ operation: 'workflowCapability', ...scope, tool, input });
  };
}
