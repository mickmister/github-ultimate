import type { AgentTool } from '@earendil-works/pi-agent-core';
import { z } from 'zod';
import { invokeWorkspaceSource, sourceToolFailure, workspaceSourceDefinitions, type WorkspaceSourceContextFactory, type WorkspaceSourceToolName } from '../src/workspace-source-tools';

/** Thin Pi projection; the host selects capabilities and supplies authorized services. */
export function workspaceSourcePiTools(contextFor: WorkspaceSourceContextFactory, allowed: readonly WorkspaceSourceToolName[]): AgentTool[] {
  return workspaceSourceDefinitions.filter(definition => allowed.includes(definition.name)).map(definition => ({
    name: definition.name, label: definition.agent!.title!, description: definition.agent!.description,
    parameters: z.toJSONSchema(definition.args![0], { io: 'input' }), replay: 'safe' as const,
    execute: async (callId, input, signal) => {
      try {
        const active = signal ?? new AbortController().signal;
        const result = await invokeWorkspaceSource(await contextFor(callId, active), definition.name, input);

        return { content: [{ type: 'text' as const, text: JSON.stringify(result) }], structuredContent: result, details: {} };
      } catch (error) { return { ...sourceToolFailure(error), details: {} }; }
    },
  }));
}
