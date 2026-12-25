import { expect, test, vi } from 'vitest';
import { loadChatWorkspaces } from '../hosted/chat-workspaces';
import type { HostedConnection, HostedRequest } from '../src/hosted-protocol';

const account = (name: string, installation = 1): HostedConnection => ({ id: crypto.randomUUID(), name, installation: { id: installation, account: name } });
const ref = (name: string) => ({ ref: `refs/documents/${name}`, object: { sha: 'a'.repeat(40), type: 'commit' } });

type Send = Parameters<typeof loadChatWorkspaces>[0];

test('cold discovery lists only authorized published workspaces without Documents, preview or storage setup', async () => {
  const connection = account('GitHub');
  const send = vi.fn(async (request: HostedRequest) => {
    if (request.operation === 'connections') return [connection];

    if (request.operation === 'repositories') return [{ full_name: 'Owner/Storage' }, { full_name: 'owner/source' }, { full_name: 'owner/storage' }];

    if (request.operation === 'gitRefs') {
      expect(request).toMatchObject({ id: connection.id, installationId: 1, prefix: 'documents/' });

      return request.repository === 'owner/storage' ? [ref('workspace-b'), ref('workspace-a'), ref('invalid/name')] : [];
    }

    throw Error(`Unexpected operation ${request.operation}`);
  });

  expect(await loadChatWorkspaces(send as Send)).toEqual({ workspaces: [
    { repository: 'owner/storage', workspace: 'workspace-a' }, { repository: 'owner/storage', workspace: 'workspace-b' },
  ], notices: [] });
  expect(send.mock.calls.filter(([request]) => request.operation === 'gitRefs')).toHaveLength(2);
  expect(new Set(send.mock.calls.map(([request]) => request.operation))).toEqual(new Set(['connections', 'repositories', 'gitRefs']));
});

test('partial repository or connection failures keep usable rows and visible notices, never cached or guessed scopes', async () => {
  const good = account('Good'), broken = account('Broken', 2);
  const send = vi.fn(async (request: HostedRequest) => {
    if (request.operation === 'connections') return [good, broken];

    if (request.operation === 'repositories') {
      if (request.id === broken.id) throw Error('Connection revoked');

      return [{ full_name: 'owner/allowed' }, { full_name: 'owner/denied' }];
    }

    if (request.operation === 'gitRefs') {
      if (request.repository === 'owner/denied') throw Error('Read authorization changed');

      return [ref('live')];
    }

    throw Error('Unexpected operation');
  });
  const result = await loadChatWorkspaces(send as Send);

  expect(result.workspaces).toEqual([{ repository: 'owner/allowed', workspace: 'live' }]);
  expect(result.notices).toEqual(['Broken: Connection revoked', 'owner/denied: Read authorization changed']);
  expect(send.mock.calls.every(([request]) => request.operation !== 'gitRefs' || request.id === good.id)).toBe(true);
});

test('ambiguous GitHub connections cannot fabricate a usable chat workspace; malformed ref namespaces fail visibly', async () => {
  const connections = [account('First'), account('Second', 2)];
  const send = vi.fn(async (request: HostedRequest) => {
    if (request.operation === 'connections') return connections;

    if (request.operation === 'repositories') return [{ full_name: 'owner/shared' }, ...(request.id === connections[0].id ? [{ full_name: 'owner/malformed' }] : [])];

    if (request.operation === 'gitRefs') { expect(request.repository).toBe('owner/malformed');

      return [{ ...ref('wrong'), ref: 'refs/heads/main' }]; }

    throw Error('Unexpected operation');
  });
  const result = await loadChatWorkspaces(send as Send);

  expect(result.workspaces).toEqual([]);
  expect(result.notices.join('\n')).toMatch(/multiple GitHub connections/);
  expect(result.notices.join('\n')).toMatch(/Unexpected workspace ref namespace/);
});

test('missing GitHub authorization is actionable and scanning bounds concurrent metadata requests', async () => {
  await expect(loadChatWorkspaces((async () => []) as Send)).rejects.toThrow('Connect an authorized GitHub account');
  const connection = account('GitHub'); let active = 0, peak = 0;

  const send = async (request: HostedRequest) => {
    if (request.operation === 'connections') return [connection];

    if (request.operation === 'repositories') return Array.from({ length: 13 }, (_, i) => ({ full_name: `owner/store-${i}` }));

    if (request.operation === 'gitRefs') {
      peak = Math.max(peak, ++active);
      await new Promise(resolve => setTimeout(resolve, 5));
      active--;

      return [ref('workspace')];
    }

    throw Error('Unexpected operation');
  };

  expect((await loadChatWorkspaces(send as Send)).workspaces).toHaveLength(13);
  expect(peak).toBeLessThanOrEqual(4);
});
