import { createPiTools } from '@mickmister/workflow-tools/pi';
import { canonicalWorkflowTools, type CanonicalWorkflowRequest } from '../src/workflow-canonical';
import type { PiBridge } from './pi-transport';

/** Same capability request for UI and in-browser Pi. Scope is host-selected,
 * not supplied by a model, and credentials remain inside Connections. */
export function canonicalWorkflowPiTools(send: PiBridge,
  scope: () => Promise<Pick<CanonicalWorkflowRequest, 'id' | 'installationId' | 'userId' | 'workspace'>>) {
  return createPiTools(async (callId, signal) => {
    const selected = await scope();

    return { actor: `github:${selected.userId}`, callId, signal,
      async authorize(_tool, input) {
        if (input.workspace !== undefined && input.workspace !== selected.workspace) throw Error('Current workspace required');
      },
      services: Object.fromEntries(canonicalWorkflowTools.map(tool => [tool, async input => {
        signal.throwIfAborted();

        return send({ operation: 'workflowCapability', ...selected, tool, input });
      }])),
    };
  }, canonicalWorkflowTools);
}
