import type { HostedConnection, HostedRequest } from '../src/hosted-protocol';
import type { ChatWorkspace } from './pi-chat-contract';
import { WorkspaceReader, type GitTransport } from './workspaces';

type Send = <T>(request: HostedRequest) => Promise<T>;
export type ChatWorkspaces = { workspaces: ChatWorkspace[]; notices: string[] };
const repositoryName = /^[\w.-]+\/[\w.-]+$/;
const message = (error: unknown) => error instanceof Error ? error.message : 'Repository unavailable.';

/** Discover from current host permissions, without a selected workspace, preview
 * configuration, Documents navigation or access to conversation-storage keys. */
export async function loadChatWorkspaces(send: Send): Promise<ChatWorkspaces> {
  const connections = (await send<HostedConnection[]>({ operation: 'connections' })).filter(c => c.installation);

  if (!connections.length) throw Error('Connect an authorized GitHub account to list workspaces.');

  const notices: string[] = [];
  const repositories = new Map<string, HostedConnection[]>();

  for (const connection of connections) {
    try {
      const available = await send<{ full_name: string }[]>({ operation: 'repositories', id: connection.id });

      for (const repository of new Set(available.map(r => r.full_name.toLowerCase()))) {
        if (!repositoryName.test(repository) || repository.length > 220) continue;

        const matches = repositories.get(repository) ?? [];

        matches.push(connection);
        repositories.set(repository, matches);
      }
    } catch (error) { notices.push(`${connection.name}: ${message(error)}`); }
  }

  const candidates = [...repositories.entries()].sort(([a], [b]) => a.localeCompare(b));
  const workspaces: ChatWorkspace[] = [];
  let next = 0;

  // Bound concurrent host requests; GitHub's matching-ref endpoint returns the
  // complete namespace, so repository inventories do not truncate workspace rows.
  await Promise.all(Array.from({ length: Math.min(4, candidates.length) }, async () => {
    while (next < candidates.length) {
      const [repository, matches] = candidates[next++];

      if (matches.length !== 1) {
        // The chat context also requires one unambiguous GitHub connection.
        notices.push(`${repository}: multiple GitHub connections grant access. Keep one workspace connection authorized to use this repository.`);
        continue;
      }

      const connection = matches[0];

      try {
        const rows = await new WorkspaceReader(send as GitTransport, connection.id, repository, connection.installation!.id).discover(undefined, ['documents/']);

        workspaces.push(...rows.filter(row => row.documents).map(row => ({ repository, workspace: row.name })));
      } catch (error) { notices.push(`${repository}: ${message(error)}`); }
    }
  }));
  workspaces.sort((a, b) => a.workspace.localeCompare(b.workspace) || a.repository.localeCompare(b.repository));

  return { workspaces, notices: notices.sort() };
}
