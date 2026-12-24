import { McpServer, type ServerContext } from '@modelcontextprotocol/server';
import { invokeWorkspaceSource, sourceToolFailure, workspaceSourceDefinitions, type WorkspaceSourceContextFactory, type WorkspaceSourceToolName } from './workspace-source-tools';

/** Official SDK projection of the same Devframe definitions. Transport and
 * authenticated identity are host-owned; this factory starts no public endpoint. */
export function workspaceSourceMcpServer(contextFor: WorkspaceSourceContextFactory, allowed: readonly WorkspaceSourceToolName[]) {
  const server = new McpServer({ name: 'alohak-workspace-source', version: '1.0.0' });

  for (const definition of workspaceSourceDefinitions.filter(value => allowed.includes(value.name))) {
    server.registerTool(definition.name, {
      title: definition.agent!.title, description: definition.agent!.description,
      inputSchema: definition.args![0], outputSchema: definition.returns!,
      annotations: { readOnlyHint: true, openWorldHint: true },
    }, async (input: unknown, context: ServerContext) => {
      try {
        const result = await invokeWorkspaceSource(await contextFor(String(context.mcpReq.id), context.mcpReq.signal), definition.name, input);

        return { content: [{ type: 'text' as const, text: JSON.stringify(result) }], structuredContent: result };
      } catch (error) { return sourceToolFailure(error); }
    });
  }

  return server;
}
