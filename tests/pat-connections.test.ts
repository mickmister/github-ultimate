import { expect, test } from 'vitest';
import { Connections, type PublicConnection } from '../src/connections';
import { MobileConnectionStore } from '../src/mobile-connection-store';
import { MobileGitHub } from '../src/mobile-github';
import { testMobileConnection } from '../src/mobile-connection-tests';

function fixture() {
  const metadata = new Map<string, string>(), vault = new Map<string, string>(), calls: string[] = [];
  const store = new MobileConnectionStore({ getItem: async k => metadata.get(k) ?? null, setItem: async (k, v) => { metadata.set(k, v); } },
    { getItem: async k => vault.get(k) ?? null, setItem: async (k, v) => { vault.set(k, v); }, removeItem: async k => { vault.delete(k); } }, () => crypto.randomUUID());
  let now = 1, allowed = true, actor = 42, write = true;
  const broker = new Connections(store, async (input, init) => {
    const url = String(input);

    calls.push(url);
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer github_pat_fixture');

    if (!allowed) return Response.json({ message: 'sensitive upstream detail' }, { status: 401 });

    if (url.endsWith('/user')) return Response.json({ id: actor, login: 'agent' });

    if (url.includes('/user/repos?')) return Response.json([{ full_name: 'owner/storage', private: true, default_branch: 'main' }]);

    if (url.endsWith('/repos/owner/storage')) return Response.json({ full_name: 'owner/storage', permissions: { push: write } });

    if (url.includes('/matching-refs/documents/')) return Response.json([]);

    if (url.endsWith('/git/ref/heads/main')) return Response.json({ object: { sha: 'a'.repeat(40), type: 'commit' } });

    throw Error(`Unexpected endpoint ${url}`);
  }, () => now);
  const github = new MobileGitHub(broker);

  return { broker, github, store, metadata, vault, calls, advance() { now += 365 * 86400000; }, revoke() { allowed = false; }, wrongActor() { actor = 43; }, readOnly() { write = false; } };
}

const source = 'https://app.example/app/';

async function connect(f: ReturnType<typeof fixture>) {
  const record = await f.github.settings({ operation: 'addPat', name: 'Agent', token: 'github_pat_fixture' }) as PublicConnection;

  await f.github.settings({ operation: 'grantOrigin', id: record.id, origin: 'https://app.example', subpath: '/app/' });

  return record;
}

test('native PAT is verified, securely persisted and rediscovered without App installation or OAuth refresh calls', async () => {
  const f = fixture(), record = await connect(f);

  expect(record).toMatchObject({ authType: 'pat', user: { id: 42 }, installation: { id: 42, kind: 'pat-account' } });
  expect(JSON.stringify([...f.metadata])).not.toContain('github_pat_fixture');
  expect(JSON.stringify([...f.vault])).toContain('github_pat_fixture');
  expect(JSON.stringify(record)).not.toContain('github_pat_fixture');
  f.advance();
  expect(await f.github.hosted(source, { operation: 'repositories', id: record.id }, () => true)).toMatchObject([{ full_name: 'owner/storage' }]);
  expect(await f.github.settings({ operation: 'probe', id: record.id, repository: 'owner/storage' })).toMatchObject({ headOid: 'a'.repeat(40) });
  const listed = await f.github.hosted(source, { operation: 'connections' }, () => true);

  expect(JSON.stringify(listed)).not.toMatch(/github_pat_fixture|refreshToken/);
  await expect(f.github.settings({ operation: 'refresh', id: record.id })).rejects.toThrow('do not use OAuth');
  await expect(f.github.settings({ operation: 'start', id: record.id })).rejects.toThrow('do not use GitHub device');
  expect(f.calls.every(url => url.startsWith('https://api.github.com/') && !url.includes('/installations'))).toBe(true);
  await expect(f.github.hosted('https://app.example/other/', { operation: 'repositories', id: record.id }, () => true)).rejects.toThrow('approved');
  await f.github.settings({ operation: 'disconnect', id: record.id });
  expect(f.vault.size).toBe(0);
  await expect(f.github.hosted(source, { operation: 'repositories', id: record.id }, () => true)).rejects.toThrow('approved');
});

test('invalid PAT is not saved; revoked PAT and account changes fail without refresh or identity substitution', async () => {
  const denied = fixture();

  denied.revoke();
  await expect(connect(denied)).rejects.toThrow('HTTP 401');
  expect(denied.metadata.size).toBe(0); expect(denied.vault.size).toBe(0);
  const f = fixture(), record = await connect(f);

  f.wrongActor();
  await expect(f.github.settings({ operation: 'verifyPat', id: record.id })).rejects.toThrow('identity changed');
  expect((await f.store.get(record.id))!.user!.id).toBe(42);
  f.revoke();
  await expect(f.github.settings({ operation: 'verifyPat', id: record.id })).rejects.toThrow('HTTP 401');
  expect(f.calls.some(url => url.includes('/login/'))).toBe(false);
});

test('PAT review admission checks actual account role and reviewer identity; diagnostics never request OAuth refresh', async () => {
  const f = fixture(), record = await connect(f);
  const request = { operation: 'reviewWrite', id: record.id, installationId: 42, repository: 'owner/storage', workspace: 'workspace', expected: null,
    text: JSON.stringify({ kind: 'review-draft', schema_version: 1, transport: 'workspace-resources', id: 'draft', reviewer: 'github:999', request: { id: 'request', version: 'a'.repeat(40), snapshot: 'b'.repeat(40) }, forms: [], progress: [], comments: [] }) };

  await expect(f.github.hosted(source, request, () => true)).rejects.toThrow('another authenticated reviewer');
  f.readOnly();
  await expect(f.github.hosted(source, request, () => true)).rejects.toThrow('repository write access');
  const checks = await testMobileConnection({ github: f.github } as never, { kind: 'github', connection: { ...record, hostedGrants: [{ origin: 'https://app.example', subpath: '/app/' }] } }, { origin: 'https://app.example', subpath: '/app/' });

  expect(checks.find(check => check.name === 'GitHub authorization')).toMatchObject({ status: 'PASS', detail: expect.stringContaining('without OAuth refresh') });
  expect(f.calls.some(url => url.includes('/installations') || url.includes('/login/'))).toBe(false);
});
