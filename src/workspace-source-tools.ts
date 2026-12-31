import { createDefineWrapperWithContext, RpcFunctionsCollectorBase } from 'devframe/rpc';
import { z } from 'zod';
import { workspaceFilesSchema, workspaceSourcesSchema } from './workspace-context-interface';

export type WorkspaceSourceToolName = 'workspace_sources' | 'workspace_files';
/** Only trusted hosts construct these services. Each service must enforce current
 * actor/workspace authorization; tool arguments never contain credentials or grants. */
export type WorkspaceSourceInvocation = {
  callId: string;
  signal: AbortSignal;
  services: Partial<Record<WorkspaceSourceToolName, (input: Record<string, unknown>, signal: AbortSignal) => Promise<Record<string, unknown>>>>;
};
export type WorkspaceSourceContextFactory = (callId: string, signal: AbortSignal) => Promise<WorkspaceSourceInvocation>;
const output = z.record(z.string(), z.json());
const define = createDefineWrapperWithContext<WorkspaceSourceInvocation>();

function sourceTool<N extends WorkspaceSourceToolName, S extends z.ZodObject>(name: N, title: string, description: string, schema: S) {
  return define({
    name, type: 'query', args: [schema] as const, returns: output,
    agent: { title, description, safety: 'read' },
    setup(context) {
      return { async handler(raw: Record<string, unknown>) {
        context.signal.throwIfAborted();
        // Devframe's validation does not apply schema defaults/transforms.
        const input = schema.parse(raw);

        if (!context.callId) throw Error('Source invocation is not bound.');

        const service = context.services[name];

        if (!service) throw Error('Source capability is not configured.');

        const result = await service(input, context.signal);

        context.signal.throwIfAborted();

        // All adapters return the same JSON value (omit optional undefined fields).
        return output.parse(JSON.parse(JSON.stringify(result)));
      } };
    },
  });
}

/** Sole source-tool definitions. Pi, MCP and codemode project this same registry. */
export const workspaceSourceDefinitions = [
  sourceTool('workspace_sources', 'Discover workspace source', 'Discover this conversation workspace’s document snapshot, associated GitHub members and explicitly configured S3 context sources. Call first for source IDs, pinned revisions and unavailable-source errors. Never infers arbitrary repositories or S3 prefixes.', workspaceSourcesSchema),
  sourceTool('workspace_files', 'Read and search workspace source', 'Read-only selected-workspace files: list directories, find path substrings, read line windows, search literal text (or regex:true for line-oriented RE2 syntax), size source metadata, or prepare a GitHub subtree for cached local search. Use source IDs from workspace_sources. size never downloads file contents. prepare fully hydrates only scopes within the memory/file/inventory budget; otherwise returns directory mode so you can list/narrow path. ignoreCase defaults true. All results carry provenance. Find/search report coverage, skipped files, remainingDirectories and nextOffset; incomplete results do not prove absence. Git commits stay pinned for this invocation. No writes or symlink/submodule traversal.', workspaceFilesSchema),
] as const;
export const workspaceContextCapabilities = workspaceSourceDefinitions.map(definition => ({
  name: definition.name, description: definition.agent!.description, schema: definition.args![0], outputSchema: definition.returns!,
}));

export async function invokeWorkspaceSource(context: WorkspaceSourceInvocation, name: WorkspaceSourceToolName, raw: unknown) {
  const definition = workspaceSourceDefinitions.find(value => value.name === name);

  if (!definition) throw Error('Unknown source capability.');

  const collector = new RpcFunctionsCollectorBase<Record<string, (input: unknown) => Promise<unknown>>, WorkspaceSourceInvocation>(context);

  collector.register(definition);

  return output.parse(await (await collector.getHandler(definition.name))(raw));
}

export function sourceToolFailure(error: unknown) {
  return { content: [{ type: 'text' as const, text: error instanceof z.ZodError ? 'Invalid source-tool arguments.' : error instanceof Error ? error.message : 'Source operation failed.' }], isError: true as const };
}
