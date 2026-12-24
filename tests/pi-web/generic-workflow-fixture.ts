import { Connections } from '../../src/connections';
import { MobileGitHub } from '../../src/mobile-github';
import { createWorkflowService } from '../../src/workflow-service';
import { previewFixture } from './preview-fixture';
// Actual pinned service implementation, not a replacement workflow engine.
// @ts-expect-error private generated Node test artifact, checked by production regressions
import { actionsService, AdmissionAuthority, decodeRecord, encodeRecord } from '../../vendor/workflow-service-conformance.mjs';

export function genericWorkflowFixture(source: string) {
  const preview = previewFixture(source), record = preview.record, commit = 'a'.repeat(40);

  if (!record.tokens) throw Error('Fixture token required');

  record.tokens.accessToken = 'ghu_fixture';
  const runtime = { repository: 'owner/runtime', commit, path: '.github/workflows/workflow-dogfood.yml' };
  const profile = { execution: { version: 1, workspace: preview.workspace, runtime, definition: { ...runtime, path: 'agent-workflows/development/workflow.yml' }, github: { installationId: 7 } },
    origins: [new URL(source).origin], appId: 123, dispatchBranch: 'runtime', members: ['1'], source: { member: 'source', repository: 'owner/source', branch: 'main', effects: ['read', 'edit', 'check', 'publish'] } };
  const rows = new Map<string, any>(); let version = 0, posts = 0;
  const authority = new AdmissionAuthority({ async read(key: string) { return structuredClone(rows.get(key) ?? null); }, async replace(key: string, expected: string | null, value: any) {
    if ((rows.get(key)?.version ?? null) !== expected) return null;

    const row = { version: String(++version), value: decodeRecord(encodeRecord(value)) };

      rows.set(key, row);

      return structuredClone(row);
  } });

  const fetcher: typeof fetch = async (url, init) => {
    if (new Headers(init?.headers).get('authorization') !== 'Bearer ghu_fixture') throw Error('Missing fixture authorization');

    const path = new URL(String(url)).pathname;

    if (path === '/user') return Response.json({ id: 1, login: 'owner' });

    if (path === '/user/installations') return Response.json({ installations: [{ id: 7, app_id: 123, account: { login: 'owner' }, permissions: { actions: 'write' } }] });

    if (path.endsWith('/repositories')) return Response.json({ repositories: ['owner/runtime', 'owner/source', preview.navigation.repository].map(full_name => ({ full_name, private: true, default_branch: 'main' })) });

    if (path.endsWith('/permission')) return Response.json({ permission: 'write' });

    if (path.endsWith('/heads/runtime')) return Response.json({ object: { sha: commit } });

    if (path.endsWith('/heads/main')) return Response.json({ object: { sha: 'b'.repeat(40) } });

    if (path.endsWith('/dispatches')) { posts++;

      return new Response(null, { status: 204 }); }

    // Reuse unrelated preview storage fixture routes with their own test token.
    const headers = new Headers(init?.headers);

    headers.set('authorization', 'Bearer private-github-secret');

    return preview.fetcher(url, { ...init, headers });
  };

  const handler = actionsService(profile, authority, fetcher);

  const transport: typeof fetch = async (url, init) => {
    if (String(url) !== 'https://service.example/v1/workflow') throw Error('Unexpected service URL');

    return handler(new Request(url, init));
  };

  const service = createWorkflowService({ endpoint: 'https://service.example/v1/workflow', repository: 'owner/runtime', workspace: preview.workspace, appId: 123, installationId: 7, members: [1], source: { member: 'source', repository: 'owner/source', branch: 'main' } }, transport);
  const store = { all: async () => [record], get: async () => record, put: async () => {}, remove: async () => {} };
  const reconnect = () => new Connections(store, fetcher, Date.now, () => crypto.randomUUID(), ms => AbortSignal.timeout(ms), undefined, undefined, undefined, service);
  const broker = reconnect();

  return { host: new MobileGitHub(broker), broker, reconnect, workspace: preview.workspace, posts: () => posts };
}
