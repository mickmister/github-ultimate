import { beforeEach, expect, test, vi } from 'vitest';
import { Connections, type ConnectionRecord, type ConnectionStore, type PublicConnection } from '../src/connections';
import { gitObject, gitTreeEntries } from '../src/scratch';
import { MobileGitHub } from '../src/mobile-github';

const defaultClient = { name: 'Example client', appId: 12345, clientId: 'Iv23ExampleClient' };

class MemoryStore implements ConnectionStore {
  records = new Map<string, ConnectionRecord>();
  async all() { return structuredClone([...this.records.values()]); }
  async get(id: string) { return structuredClone(this.records.get(id)); }
  async put(record: ConnectionRecord) { this.records.set(record.id, structuredClone(record)); }
  async remove(id: string) { this.records.delete(id); }
}
let store: MemoryStore, broker: Connections, clock: number;
let calls: { url: string; init: RequestInit }[], oauthResults: unknown[];
let permissions: Record<string, string>;
let gitResponses: Map<string, unknown>;
let apiOverride: ((url: string, init: RequestInit) => Response | undefined) | undefined;
const credentials = (suffix = 'one') => ({ access_token: `ghu_access_${suffix}`, refresh_token: `ghr_refresh_${suffix}`, token_type: 'bearer', expires_in: 28800, refresh_token_expires_in: 15897600 });

beforeEach(() => {
  store = new MemoryStore(); clock = 100000; calls = []; oauthResults = [];
  gitResponses = new Map();
  apiOverride = undefined;
  permissions = { contents: 'read', metadata: 'read', actions: 'write' };
  broker = new Connections(store, vi.fn(async (input, init = {}) => {
    const url = String(input);

    calls.push({ url, init });
    const override = apiOverride?.(url, init);

    if (override) return override;

    if (url.endsWith('/device/code')) return Response.json({ device_code: 'private-device-code', user_code: 'TEST-CODE', verification_uri: 'https://github.com/login/device', expires_in: 900, interval: 5 });

    if (url.endsWith('/oauth/access_token')) return Response.json(oauthResults.shift() ?? credentials());

    if (url.endsWith('/user')) return Response.json({ login: 'mickmister', id: 1 });

    if (url.includes('/user/installations?')) return Response.json({ installations: [
      { id: 1, app_id: defaultClient.appId, account: { login: 'mickmister' }, permissions },
      { id: 2, app_id: 999, account: { login: 'other-app' }, permissions },
    ] });

    if (url.includes('/user/installations/1/repositories?')) return Response.json({ repositories: [{ full_name: 'mickmister/workspace-storage', private: true, default_branch: 'feature/test' }] });

    if (url.endsWith('/git/ref/heads/feature/test')) return Response.json({ object: { sha: 'a'.repeat(40), type: 'commit' } });

    const route = url.split('/git/')[1];

    if (gitResponses.has(route)) return Response.json(gitResponses.get(route));

    throw new Error(`Unexpected request ${url}`);
  }), () => clock);
});

async function add(client = defaultClient) { return await broker.handle({ operation: 'add', ...client }) as PublicConnection; }

async function login(client = defaultClient) {
  const connection = await add(client);

  await broker.handle({ operation: 'start', id: connection.id }); clock += 5000;
  await broker.handle({ operation: 'poll', id: connection.id });

  return connection;
}

test('scratch imports enforce original page, user, installation and repository before reading pinned files', async () => {
  const connection = await login(), commit = 'a'.repeat(40), blob = gitObject('blob', 'Pinned\n');
  const entries = [{ name: 'README.md', mode: '100644' as const, type: 'blob' as const, oid: blob, size: 7 }], tree = gitTreeEntries(entries);

  await broker.handle({ operation: 'selectInstallation', id: connection.id, installationId: 1 });
  await broker.handle({ operation: 'grantOrigin', id: connection.id, origin: 'https://example.test', subpath: '/app/' });
  gitResponses.set(`commits/${commit}`, { sha: commit, tree: { sha: tree } });
  gitResponses.set(`trees/${tree}?recursive=1`, { sha: tree, truncated: false, tree: [{ path: 'README.md', mode: '100644', type: 'blob', sha: blob, size: 7 }] });
  gitResponses.set(`blobs/${blob}`, { sha: blob, encoding: 'base64', size: 7, content: Buffer.from('Pinned\n').toString('base64') });
  const request = { operation: 'agentSnapshot', id: connection.id, userId: 1, installationId: 1, repository: 'mickmister/workspace-storage', commit, directory: '' };

  apiOverride = url => url.endsWith('/graphql') ? Response.json({ data: { repository: { object: { oid: tree, entries: entries.map(e => ({ ...e, mode: parseInt(e.mode, 8) })) } } } }) : undefined;
  expect(await broker.handleHosted('https://example.test/app/', request)).toMatchObject({ files: [], base: { tree } });
  expect(calls.some(c => c.url.includes('/blobs/'))).toBe(false);
  const count = calls.length;

  for (const patch of [{ userId: 9 }, { installationId: 9 }, { repository: 'other/private' }]) await expect(broker.handleHosted('https://example.test/app/', { ...request, ...patch })).rejects.toThrow();
  await expect(broker.handleHosted('https://example.test/elsewhere/', request)).rejects.toThrow('approved');
  expect(calls.slice(count).some(call => call.url.includes('/repos/other/'))).toBe(false);
});

test('Pi repository tools reject a changed GitHub identity or installation before issuing API reads', async () => {
  const connection = await login();

  await broker.handle({ operation: 'selectInstallation', id: connection.id, installationId: 1 });
  await broker.handle({ operation: 'grantOrigin', id: connection.id, origin: 'https://example.test', subpath: '/app/' });
  const request = { operation: 'agentProbe', id: connection.id, installationId: 1, userId: 1, repository: 'mickmister/workspace-storage' };

  expect(await broker.handleHosted('https://example.test/app/pi.html', request)).toMatchObject({ headOid: 'a'.repeat(40) });
  const count = calls.length;

  for (const patch of [{ userId: 99 }, { installationId: 99 }, { repository: 'outside/repo' }]) await expect(broker.handleHosted('https://example.test/app/pi.html', { ...request, ...patch })).rejects.toThrow();
  // Identity mismatches never send HTTP; denied repositories may refresh the
  // authorized repository list, but never request the outside repository.
  expect(calls.slice(count).every(call => !call.url.includes('/repos/outside/'))).toBe(true);
});

test('in-app source comparisons pin the ancestor/candidate, preserve missing patch coverage and reject outside repositories', async () => {
  const connection = await login(), base = 'a'.repeat(40), candidate = 'b'.repeat(40);

  await broker.handle({ operation: 'selectInstallation', id: connection.id, installationId: 1 });
  await broker.handle({ operation: 'grantOrigin', id: connection.id, origin: 'https://example.test', subpath: '/pi-web/' });
  apiOverride = url => url.includes('/compare/') ? Response.json({ base_commit: { sha: base }, merge_base_commit: { sha: base }, total_commits: 1, commits: [{ sha: candidate }], files: [{ filename: 'one.ts', status: 'modified', additions: 7, deletions: 3, patch: '@@\n+new\n-old' }, { filename: 'binary.png', status: 'added', additions: 0, deletions: 0 }] }) : undefined;
  const request = { operation: 'sourceCompare', id: connection.id, installationId: 1, repository: 'mickmister/workspace-storage', base, candidate };

  expect(await broker.handleHosted('https://example.test/pi-web/', request)).toMatchObject({ base, candidate, fileCount: 2, additions: 7, deletions: 3, patchUnavailable: expect.stringContaining('omitted') });
  expect(await new MobileGitHub(broker).hosted('https://example.test/pi-web/', request, () => true)).toMatchObject({ base, candidate, fileCount: 2 });
  const count = calls.length;

  await expect(broker.handleHosted('https://example.test/pi-web/', { ...request, repository: 'outside/repo' })).rejects.toThrow('not available');
  await expect(broker.handleHosted('https://example.test/other/', request)).rejects.toThrow('approved');
  expect(calls.slice(count).some(c => c.url.includes('/repos/outside/'))).toBe(false);
});

test('GraphQL broker validates operation AST before HTTP and preserves query variables and partial errors', async () => {
  const connection = await login();

  await broker.handle({ operation: 'selectInstallation', id: connection.id, installationId: 1 });
  await broker.handle({ operation: 'grantOrigin', id: connection.id, origin: 'https://example.test', subpath: '/app/' });
  const request = { operation: 'agentGraphql', id: connection.id, userId: 1, installationId: 1, query: 'query($name:String!){ repository(owner:"other",name:$name){... Fields} } fragment Fields on Repository { name }', variables: { name: 'accessible-repo' } };
  const partial = { data: { repository: null }, errors: [{ message: 'Repository not found' }] };

  apiOverride = (url, init) => { if (!url.endsWith('/graphql')) return;

    expect(init.method).toBe('POST'); expect(JSON.parse(String(init.body))).toEqual({ query: request.query, variables: request.variables }); expect(new Headers(init.headers).get('Authorization')).toBe('Bearer ghu_access_one');

    return Response.json(partial); };

  expect(await broker.handleHosted('https://example.test/app/', request)).toEqual(partial);
  const before = calls.length;

  for (const query of ['# query disguise\n mutation { deleteIssue(input:{id:"x"}){clientMutationId} }', 'query A{viewer{login}} mutation B{deleteIssue(input:{id:"x"}){clientMutationId}}', 'query A{viewer{login}} query B{viewer{login}}', 'subscription { viewer { login } }', '{ broken']) await expect(broker.handleHosted('https://example.test/app/', { ...request, query })).rejects.toThrow();
  await expect(broker.handleHosted('https://example.test/app/', { ...request, userId: 99 })).rejects.toThrow('changed');
  await expect(broker.handleHosted('https://example.test/other/', request)).rejects.toThrow('approved');
  expect(calls).toHaveLength(before);
});

test('Actions reads enforce installation, repository, Actions permission and original page grant', async () => {
  const connection = await login();

  await broker.handle({ operation: 'selectInstallation', id: connection.id, installationId: 1 });
  await broker.handle({ operation: 'grantOrigin', id: connection.id, origin: 'https://example.test', subpath: '/app/' });
  const request = { operation: 'actionsRead', id: connection.id, installationId: 1, repository: 'mickmister/workspace-storage', run: 10, attempt: 2, kind: 'jobs', page: 1 };

  apiOverride = url => url.includes('/actions/runs/10/attempts/2/jobs?') ? Response.json({ total_count: 0, jobs: [] }) : undefined;
  expect(await broker.handleHosted('https://example.test/app/', request)).toEqual({ total_count: 0, jobs: [] });
  await expect(broker.handleHosted('https://example.test/sibling/', request)).rejects.toThrow('approved');
  await expect(broker.handleHosted('https://example.test/app/', { ...request, installationId: 2 })).rejects.toThrow('installation');
  await expect(broker.handleHosted('https://example.test/app/', { ...request, repository: 'other/private' })).rejects.toThrow('Actions read');
  permissions = { contents: 'read', metadata: 'read' };
  // New broker instance avoids the installation response cache from the allowed read.
  const fresh = new Connections(store, vi.fn(async input => {
    const url = String(input);

    if (url.includes('/user/installations?')) return Response.json({ installations: [{ id: 1, app_id: defaultClient.appId, account: { login: 'mickmister' }, permissions }] });

    throw Error('Forbidden request must stop at permission check.');
  }), () => clock);

  await expect(fresh.handleHosted('https://example.test/app/', request)).rejects.toThrow();
});

async function nativeReads() {
  const connection = await login(), origin = 'https://example.test';

  await broker.handle({ operation: 'selectInstallation', id: connection.id, installationId: 1 });
  await broker.handle({ operation: 'grantOrigin', id: connection.id, origin, subpath: '/app/' });
  const releases: (() => void)[] = [];

  apiOverride = url => {
    if (!url.includes('/git/blobs/')) return;

    const sha = url.split('/').at(-1)!;

    return new Response(new ReadableStream({ start(controller) {
      releases.push(() => { controller.enqueue(new TextEncoder().encode(JSON.stringify({ sha, size: 3, encoding: 'base64', content: 'YWJj' }))); controller.close(); });
    } }));
  };

  const request = (index: number) => ({ operation: 'gitBlob', namespace: 'dolt', id: connection.id, installationId: 1, repository: 'mickmister/workspace-storage', workspace: 'test', oid: String(index).repeat(40) });

  return { connection, origin, releases, request };
}

test('native HTTP bodies overlap with a six-read cap and refresh rotation stays serialized', async () => {
  const { connection, origin, releases, request } = await nativeReads();

  clock += 28800000; oauthResults.push(credentials('rotated'));
  const reads = Promise.all([1, 2, 3, 4, 5, 6, 7].map(index => broker.handleHosted(origin + '/app/', request(index))));

  await vi.waitFor(() => expect(releases).toHaveLength(6));
  expect(calls.filter(call => String(call.init.body).includes('grant_type=refresh_token'))).toHaveLength(1);
  expect(calls.filter(call => call.url.includes('/git/blobs/')).every(call => (call.init.headers as Record<string, string>).Authorization === 'Bearer ghu_access_rotated')).toBe(true);
  // Management is not blocked by downloading bodies; completion cannot save an
  // old token-bearing connection record over a newer rotation.
  oauthResults.push(credentials('newer')); await broker.handle({ operation: 'refresh', id: connection.id });
  releases[0](); await vi.waitFor(() => expect(releases).toHaveLength(7));
  releases.slice(1).forEach(release => release());
  expect(await reads).toHaveLength(7);
  expect((await store.get(connection.id))!.tokens!.refreshToken).toBe('ghr_refresh_newer');
});

async function documentReads() {
  const fixture = await nativeReads();

  return { ...fixture, request(index: number) {
    const { namespace: _, ...request } = fixture.request(index);

    return { ...request, cacheRetain: true };
  } };
}

test('document downloads overlap without a broker concurrency cap and do not block token rotation', async () => {
  const { connection, origin, releases, request } = await documentReads();

  clock += 28800000; oauthResults.push(credentials('rotated'));
  // Seven callers prove the broker does not implement the app's six-read policy.
  const reads = Promise.all([1, 2, 3, 4, 5, 6, 7].map(index => broker.handleHosted(origin + '/app/', request(index))));

  await vi.waitFor(() => expect(releases).toHaveLength(7));
  expect(calls.filter(call => String(call.init.body).includes('grant_type=refresh_token'))).toHaveLength(1);
  expect(calls.filter(call => call.url.includes('/git/blobs/')).every(call => (call.init.headers as Record<string, string>).Authorization === 'Bearer ghu_access_rotated')).toBe(true);
  oauthResults.push(credentials('newer')); await broker.handle({ operation: 'refresh', id: connection.id });
  releases.forEach(release => release());
  expect(await reads).toHaveLength(7);
  expect((await store.get(connection.id))!.tokens!.refreshToken).toBe('ghr_refresh_newer');
});

test.each(['revokeOrigin', 'disconnect', 'remove', 'selectInstallation', 'narrowGrant', 'navigate'])('in-flight document reads disclose nothing after %s', async operation => {
  const { connection, origin, releases, request } = await documentReads(); let current = true;
  const reads = Promise.allSettled([1, 2, 3, 4, 5, 6, 7].map(index => broker.handleHosted(origin + '/app/', request(index), () => current)));

  await vi.waitFor(() => expect(releases).toHaveLength(7));

  if (operation === 'navigate') current = false;
  else if (operation === 'narrowGrant') await broker.handle({ operation: 'grantOrigin', id: connection.id, origin, subpath: '/other/', replace: { origin, subpath: '/app/' } });
  else await broker.handle({ operation, id: connection.id, ...(operation === 'revokeOrigin' ? { origin, subpath: '/app/' } : operation === 'selectInstallation' ? { installationId: 1 } : {}) });

  releases.forEach(release => release());
  expect((await reads).every(result => result.status === 'rejected')).toBe(true);

  if (operation === 'disconnect') expect((await store.get(connection.id))!.tokens).toBeUndefined();

  if (operation === 'remove') expect(await store.get(connection.id)).toBeUndefined();
});

test('document throttling persists cooldown and prevents subsequent HTTP calls', async () => {
  const { connection, origin, request } = await documentReads();

  apiOverride = url => url.includes('/git/blobs/') ? Response.json({ message: 'rate limited' }, { status: 429, headers: { 'Retry-After': '120' } }) : undefined;
  await expect(broker.handleHosted(origin + '/app/', request(1))).rejects.toThrow('rate limit');
  expect((await store.get(connection.id))!.apiCooldown!.until).toBeGreaterThan(clock);
  const count = calls.length;

  await expect(broker.handleHosted(origin + '/app/', request(2))).rejects.toThrow('No request was sent');
  expect(calls).toHaveLength(count);
});

test.each(['revokeOrigin', 'disconnect', 'remove', 'selectInstallation', 'narrowGrant', 'navigate'])('in-flight and queued native reads disclose nothing after %s', async operation => {
  const { connection, origin, releases, request } = await nativeReads(); let current = true;
  const reads = Promise.allSettled([1, 2, 3, 4, 5, 6, 7].map(index => broker.handleHosted(origin + '/app/', request(index), () => current)));

  await vi.waitFor(() => expect(releases).toHaveLength(6));

  if (operation === 'navigate') current = false;
  else if (operation === 'narrowGrant') await broker.handle({ operation: 'grantOrigin', id: connection.id, origin, subpath: '/other/', replace: { origin, subpath: '/app/' } });
  else await broker.handle({ operation, id: connection.id, ...(operation === 'revokeOrigin' ? { origin, subpath: '/app/' } : operation === 'selectInstallation' ? { installationId: 1 } : {}) });

  releases.forEach(release => release());
  expect((await reads).every(result => result.status === 'rejected')).toBe(true);
  expect(releases).toHaveLength(6);

  if (operation === 'disconnect') expect((await store.get(connection.id))!.tokens).toBeUndefined();

  if (operation === 'remove') expect(await store.get(connection.id)).toBeUndefined();
});

test('native throttling persists cooldown and prevents subsequent HTTP calls', async () => {
  const { connection, origin, request } = await nativeReads();

  apiOverride = url => url.includes('/git/blobs/') ? Response.json({ message: 'rate limited' }, { status: 429, headers: { 'Retry-After': '120' } }) : undefined;
  await expect(broker.handleHosted(origin + '/app/', request(1))).rejects.toThrow('rate limit');
  expect((await store.get(connection.id))!.apiCooldown!.until).toBeGreaterThan(clock);
  const count = calls.length;

  await expect(broker.handleHosted(origin + '/app/', request(2))).rejects.toThrow('No request was sent');
  expect(calls).toHaveLength(count);
});

test.each(['native', 'document'])('%s response streams are cancelled when authority changes before body admission', async kind => {
  const { connection, origin, request } = await (kind === 'native' ? nativeReads() : documentReads()); const cancel = vi.fn();
  let revoked: Promise<unknown> | undefined;

  apiOverride = url => {
    if (!url.includes('/git/blobs/')) return;

    revoked = broker.handle({ operation: 'revokeOrigin', id: connection.id, origin, subpath: '/app/' });

    return new Response(new ReadableStream({ cancel }));
  };

  await expect(broker.handleHosted(origin + '/app/', request(1))).rejects.toThrow('access changed');
  await revoked; expect(cancel).toHaveBeenCalledOnce();
});

test.each(['native', 'document'])('invalid %s objects are evicted so an explicit retry can fetch a valid response', async kind => {
  const { origin, request } = await (kind === 'native' ? nativeReads() : documentReads()); let valid = false, blobs = 0;

  apiOverride = url => {
    if (!url.includes('/git/blobs/')) return;

    blobs++;

    return Response.json({ sha: (valid ? '1' : '2').repeat(40), size: 3, encoding: 'base64', content: 'YWJj' });
  };

  await expect(broker.handleHosted(origin + '/app/', request(1))).rejects.toThrow('identity mismatch');
  valid = true;
  expect(await broker.handleHosted(origin + '/app/', request(1))).toMatchObject({ content: 'YWJj' });
  expect(blobs).toBe(2);
});
test('device flow enforces polling interval/slow_down and never returns device codes or tokens', async () => {
  const connection = await add();
  const started = await broker.handle({ operation: 'start', id: connection.id });

  expect(JSON.stringify(started)).toContain('TEST-CODE');
  expect(JSON.stringify(started)).not.toContain('private-device-code');
  await broker.handle({ operation: 'poll', id: connection.id });
  expect(calls).toHaveLength(1);
  oauthResults.push({ error: 'slow_down' }); clock += 5000;
  await broker.handle({ operation: 'poll', id: connection.id });
  expect((await store.get(connection.id))!.pending!.interval).toBe(10);
  clock += 5000; await broker.handle({ operation: 'poll', id: connection.id });
  expect(calls).toHaveLength(2);
  clock += 5000;
  const loggedIn = await broker.handle({ operation: 'poll', id: connection.id });

  expect(JSON.stringify(loggedIn)).not.toMatch(/ghu_|ghr_|private-device/);
  expect((await store.get(connection.id))!.tokens!.accessToken).toBe('ghu_access_one');
  const deviceRequest = new URLSearchParams(String(calls[0].init.body));

  expect(deviceRequest.get('scope')).toBe('offline_access');
  expect(calls.every(c => !String(c.init.body).includes('client_secret'))).toBe(true);
});
test('pending and denied authorization are distinct from success and expiry stops polling', async () => {
  const connection = await add();

  await broker.handle({ operation: 'start', id: connection.id });
  clock += 5000; oauthResults.push({ error: 'authorization_pending' });
  expect((await broker.handle({ operation: 'poll', id: connection.id }) as PublicConnection).connected).toBe(false);
  clock += 5000; oauthResults.push({ error: 'access_denied' });
  await expect(broker.handle({ operation: 'poll', id: connection.id })).rejects.toThrow('denied');
  expect((await store.get(connection.id))!.pending).toBeUndefined();
  await broker.handle({ operation: 'start', id: connection.id }); clock += 900001;
  const count = calls.length;

  await expect(broker.handle({ operation: 'poll', id: connection.id })).rejects.toThrow('expired');
  expect(calls).toHaveLength(count);
});
test('two App connections keep independent credentials and disconnect cannot resurrect an in-flight refresh', async () => {
  const first = await login(), second = await login({ name: 'Organization client', appId: 999, clientId: 'Iv23OtherClient' });

  oauthResults.push(credentials('rotated'));
  const refresh = broker.handle({ operation: 'refresh', id: first.id });
  const disconnect = broker.handle({ operation: 'disconnect', id: first.id });

  await Promise.all([refresh, disconnect]);
  expect((await store.get(first.id))!.tokens).toBeUndefined();
  expect((await store.get(second.id))!.tokens!.accessToken).toBe('ghu_access_one');
  const secondInstallations = await broker.handle({ operation: 'installations', id: second.id });

  expect(secondInstallations).toMatchObject([{ app_id: 999, id: 2 }]);
  expect(JSON.stringify(await broker.handle({ operation: 'list' }))).not.toMatch(/ghu_|ghr_/);
});
test('expired-token reads rotate once, persist refresh credentials and use the new access token', async () => {
  const connection = await login();

  clock += 28800000;
  oauthResults.push(credentials('rotated'));
  await Promise.all([broker.handle({ operation: 'installations', id: connection.id }), broker.handle({ operation: 'installations', id: connection.id })]);
  const refreshes = calls.filter(c => String(c.init.body).includes('grant_type=refresh_token'));

  expect(refreshes).toHaveLength(1);
  expect(String(refreshes[0].init.body)).toContain('refresh_token=ghr_refresh_one');
  expect(String(refreshes[0].init.body)).not.toContain('client_secret');
  expect((await store.get(connection.id))!.tokens!.refreshToken).toBe('ghr_refresh_rotated');
  expect(calls.filter(c => c.url.includes('/user/installations?')).every(c => (c.init.headers as Record<string, string>).Authorization === 'Bearer ghu_access_rotated')).toBe(true);
});
test('an invalid refresh clears credentials without disclosing error payloads', async () => {
  const connection = await login();

  oauthResults.push({ error: 'bad_refresh_token', error_description: 'SECRET_SERVER_DETAIL' });
  await expect(broker.handle({ operation: 'refresh', id: connection.id })).rejects.toThrow('Refresh did not succeed');
  expect((await store.get(connection.id))!.tokens).toBeUndefined();
});
test.each([
  ['bad_refresh_token', 'already rotated', true],
  ['invalid_grant', 'no longer valid', true],
  ['expired_token', 'token expired', true],
  ['incorrect_client_credentials', 'Client ID', false],
  ['unauthorized_client', 'device-flow', false],
  ['unsupported_grant_type', 'up to date', false],
  ['temporarily_unavailable', 'Retry later', false],
  ['server_error', 'Retry later', false],
])('refresh explains %s with safe guidance and preserves the intended credential state', async (error, guidance, cleared) => {
  const connection = await login();

  oauthResults.push({ error, error_description: 'SECRET_SERVER_DETAIL', error_uri: 'https://example.com/ghr_secret' });
  let message = '';

  try { await broker.handle({ operation: 'refresh', id: connection.id }); }
  catch (cause) { message = (cause as Error).message; }

  expect(message).toContain(`(${error})`);
  expect(message).toContain(guidance);
  expect(message).not.toMatch(/SECRET_SERVER_DETAIL|ghr_secret|example.com/);
  expect(Boolean((await store.get(connection.id))!.tokens)).toBe(!cleared);
});
test.each(['ghr_reflected_secret', 'constructor', '__proto__', { secret: 'ghr_reflected_secret' }])('refresh never reflects unknown OAuth errors: %j', async error => {
  const connection = await login();

  oauthResults.push({ error, error_description: 'SECRET_SERVER_DETAIL' });
  let message = '';

  try { await broker.handle({ operation: 'refresh', id: connection.id }); }
  catch (cause) { message = (cause as Error).message; }

  expect(message).toContain('GitHub returned an unrecognized OAuth error');
  expect(message).not.toMatch(/ghr_reflected_secret|SECRET_SERVER_DETAIL|constructor|__proto__/);
  expect((await store.get(connection.id))!.tokens).toBeDefined();
});
test('only installations belonging to the declared App can be selected; broad client writes are rejected', async () => {
  const connection = await login();
  const installations = await broker.handle({ operation: 'installations', id: connection.id });

  expect(installations).toHaveLength(1);
  await expect(broker.handle({ operation: 'selectInstallation', id: connection.id, installationId: 2 })).rejects.toThrow('not available');
  permissions.contents = 'write';
  await expect(broker.handle({ operation: 'selectInstallation', id: connection.id, installationId: 1 })).resolves.toHaveProperty('installation.id', 1);
  permissions.administration = 'write';
  await expect(broker.handle({ operation: 'selectInstallation', id: connection.id, installationId: 1 })).rejects.toThrow('only for Contents and Actions');
});
test('private read is bound to selected installation, supports branch slashes, and uses only GET API requests', async () => {
  const connection = await login();

  await expect(broker.handle({ operation: 'probe', id: connection.id, repository: 'mickmister/workspace-storage' })).rejects.toThrow('Select an installation');
  await broker.handle({ operation: 'selectInstallation', id: connection.id, installationId: 1 });
  const result = await broker.handle({ operation: 'probe', id: connection.id, repository: 'mickmister/workspace-storage' });

  expect(result).toMatchObject({ private: true, headOid: 'a'.repeat(40) });
  await expect(broker.handle({ operation: 'probe', id: connection.id, repository: 'other-org/other-repo' })).rejects.toThrow('not available');
  expect(calls.filter(c => c.url.startsWith('https://api.github.com')).every(c => !c.init.method || c.init.method === 'GET')).toBe(true);
  expect(calls.every(c => c.init.redirect === 'error' && c.init.credentials === 'omit')).toBe(true);
});
test('rejects arbitrary endpoints, operations and unknown fields before sending requests', async () => {
  const connection = await add();

  expect(() => broker.handle({ operation: 'fetch', id: connection.id, url: 'https://evil.example' })).toThrow();
  expect(() => broker.handle({ operation: 'start', id: connection.id, client_secret: 'secret' })).toThrow();
  expect(calls).toHaveLength(0);
});
test('expired refresh and non-expiring device credentials require a new sign-in', async () => {
  const connection = await login();

  clock += 15897600001;
  await expect(broker.handle({ operation: 'refresh', id: connection.id })).rejects.toThrow('Sign in again');
  await broker.handle({ operation: 'disconnect', id: connection.id });
  await broker.handle({ operation: 'start', id: connection.id }); clock += 5000;
  oauthResults.push({ access_token: 'non-expiring-secret', token_type: 'bearer' });
  await expect(broker.handle({ operation: 'poll', id: connection.id })).rejects.toThrow('Expected expiring');
  expect((await store.get(connection.id))!.tokens).toBeUndefined();
});

test('hosted access is exact-origin and connection scoped, read-only, revocable and credential-free', async () => {
  const first = await login(), second = await login();

  for (const connection of [first, second]) await broker.handle({ operation: 'selectInstallation', id: connection.id, installationId: 1 });
  const origin = 'https://mickmister.github.io';

  await expect(broker.handleHosted(origin, { operation: 'connections' })).rejects.toThrow('no approved');
  await broker.handle({ operation: 'grantOrigin', id: first.id, origin });
  const result = await broker.handleHosted(origin, { operation: 'connections' });

  expect(result).toMatchObject([{ id: first.id }]);
  expect(result).toHaveLength(1);
  expect(JSON.stringify(result)).not.toMatch(/ghu_|ghr_|userCode|clientId|device/);
  await expect(broker.handleHosted(origin, { operation: 'probe', id: second.id, repository: 'mickmister/workspace-storage' })).rejects.toThrow('not approved');
  await expect(broker.handleHosted('https://other.github.io', { operation: 'connections' })).rejects.toThrow('no approved');
  expect(() => broker.handleHosted(origin, { operation: 'refresh', id: first.id })).toThrow();
  expect(() => broker.handleHosted(origin, { operation: 'probe', id: first.id, repository: 'mickmister/workspace-storage', url: 'https://evil.example' })).toThrow();
  expect(await broker.handleHosted(origin, { operation: 'probe', id: first.id, repository: 'mickmister/workspace-storage' })).toMatchObject({ private: true });
  await broker.handle({ operation: 'grantOrigin', id: second.id, origin });
  expect(await broker.handleHosted(origin, { operation: 'connections' })).toHaveLength(2);
  await broker.handle({ operation: 'revokeOrigin', id: first.id, origin });
  expect(await broker.handleHosted(origin, { operation: 'connections' })).toMatchObject([{ id: second.id }]);
  await broker.handle({ operation: 'disconnect', id: second.id });
  await expect(broker.handleHosted(origin, { operation: 'connections' })).rejects.toThrow('no approved');
});

test('multiple document subtree pairs stay connection-scoped and atomic edits retire legacy broad grants', async () => {
  const first = await login(), second = await login();

  for (const record of [first, second]) await broker.handle({ operation: 'selectInstallation', id: record.id, installationId: 1 });
  const origin = 'https://example.test';

  await broker.handle({ operation: 'grantOrigin', id: first.id, origin, subpath: '/one' });
  await broker.handle({ operation: 'grantOrigin', id: first.id, origin, subpath: '/extra/' });
  await broker.handle({ operation: 'grantOrigin', id: second.id, origin, subpath: '/two/' });
  expect(await broker.handleHosted(origin + '/one/doc', { operation: 'connections' })).toMatchObject([{ id: first.id }]);
  expect(await broker.handleHosted(origin + '/two/', { operation: 'connections' })).toMatchObject([{ id: second.id }]);
  expect(await broker.handleHosted(origin + '/extra/', { operation: 'connections' })).toMatchObject([{ id: first.id }]);
  await expect(broker.handleHosted(origin + '/one-other/', { operation: 'connections' })).rejects.toThrow('no approved');
  const before = calls.length;

  await expect(broker.handleHosted(origin + '/one/', { operation: 'probe', id: second.id, repository: 'mickmister/workspace-storage' })).rejects.toThrow('not approved');
  expect(calls).toHaveLength(before);
  const legacy = (await store.get(first.id))!;

  legacy.origins = [origin]; delete legacy.hostedGrants; await store.put(legacy);
  await broker.handle({ operation: 'grantOrigin', id: first.id, origin, subpath: '/narrow/', replace: { origin, subpath: '/' } });
  expect((await store.get(first.id))!.origins).toBeUndefined();
  await expect(broker.handleHosted(origin + '/one/', { operation: 'discover' })).rejects.toThrow('no approved');
  await broker.handle({ operation: 'revokeOrigin', id: first.id, origin, subpath: '/narrow/' });
  await expect(broker.handleHosted(origin + '/narrow/', { operation: 'discover' })).rejects.toThrow('no approved');
});

test('extension remembers only navigation hints per original document and revalidates saved access', async () => {
  const record = await login();

  await broker.handle({ operation: 'selectInstallation', id: record.id, installationId: 1 });
  const origin = 'https://example.test';

  await broker.handle({ operation: 'grantOrigin', id: record.id, origin });
  const navigation = { connectionId: record.id, installationId: 1, repository: 'owner/storage', workspace: 'workspace-a', documentId: 'note-a', documentPath: 'notes/a.md' };

  await broker.handleHosted(origin + '/app/', { operation: 'saveNavigation', navigation });
  broker = new Connections(store);
  expect(await broker.handleHosted(origin + '/app/#/documents', { operation: 'loadNavigation' })).toEqual(navigation);
  expect(await broker.handleHosted(origin + '/sibling/', { operation: 'loadNavigation' })).toBeNull();
  await expect(broker.handleHosted(origin + '/app/', { operation: 'saveNavigation', navigation: { ...navigation, installationId: 99 } })).rejects.toThrow('installation changed');
  expect(() => broker.handleHosted(origin + '/app/', { operation: 'saveNavigation', navigation: { ...navigation, content: 'private body' } })).toThrow();
  await broker.handleHosted(origin + '/app/', { operation: 'forgetNavigation' });
  expect(await broker.handleHosted(origin + '/app/', { operation: 'loadNavigation' })).toBeNull();
  await broker.handleHosted(origin + '/app/', { operation: 'saveNavigation', navigation });
  await broker.handle({ operation: 'revokeOrigin', id: record.id, origin });
  await expect(broker.handleHosted(origin + '/app/', { operation: 'loadNavigation' })).rejects.toThrow('no approved');
});

test('Git object reads recheck repository authorization, restrict ref prefixes and strip API metadata', async () => {
  const connection = await login();
  const origin = 'https://mickmister.github.io';

  await broker.handle({ operation: 'selectInstallation', id: connection.id, installationId: 1 });
  await broker.handle({ operation: 'grantOrigin', id: connection.id, origin });
  const request = { operation: 'gitRefs', id: connection.id, installationId: 1, repository: 'mickmister/workspace-storage', prefix: 'documents/' };
  const ref = { ref: 'refs/documents/workspace-a', object: { sha: 'a'.repeat(40), type: 'commit', url: 'not-returned' }, url: 'not-returned' };

  gitResponses.set('matching-refs/documents/', [ref]);
  expect(await broker.handleHosted(origin, request)).toEqual([{ ref: ref.ref, object: { sha: ref.object.sha, type: 'commit' } }]);
  const count = calls.filter(call => call.url.includes('/git/')).length;

  await expect(broker.handleHosted(origin, { ...request, repository: 'other/private' })).rejects.toThrow('not available');
  expect(calls.filter(call => call.url.includes('/git/'))).toHaveLength(count);
  for (const prefix of ['heads/', '../', 'documents/workspace-a?x=y']) expect(() => broker.handleHosted(origin, { ...request, prefix })).toThrow();
  expect(() => broker.handleHosted(origin, { ...request, url: 'https://other.invalid' })).toThrow();
  gitResponses.set('matching-refs/documents/', [{ ...ref, ref: 'refs/heads/main' }]);
  await expect(broker.handleHosted(origin, request)).rejects.toThrow('outside');
  await broker.handle({ operation: 'revokeOrigin', id: connection.id, origin });
  await expect(broker.handleHosted(origin, request)).rejects.toThrow('no approved');
});

test('Git snapshot reads reject truncated trees, identity mismatches, oversized and malformed blobs', async () => {
  const connection = await login(); const origin = 'https://mickmister.github.io', oid = 'a'.repeat(40);

  await broker.handle({ operation: 'selectInstallation', id: connection.id, installationId: 1 });
  await broker.handle({ operation: 'grantOrigin', id: connection.id, origin });
  const base = { id: connection.id, installationId: 1, repository: 'mickmister/workspace-storage', oid, workspace: 'workspace-a' };

  gitResponses.set(`commits/${oid}`, { sha: 'b'.repeat(40), tree: { sha: oid } });
  await expect(broker.handleHosted(origin, { ...base, operation: 'gitCommit' })).rejects.toThrow('identity');
  gitResponses.set(`trees/${oid}?recursive=1`, { sha: oid, truncated: true, tree: [] });
  await expect(broker.handleHosted(origin, { ...base, operation: 'gitTree' })).rejects.toThrow('truncated');
  gitResponses.set(`blobs/${oid}`, { sha: oid, size: 16 * 1024 * 1024 + 1, encoding: 'base64', content: '' });
  await expect(broker.handleHosted(origin, { ...base, operation: 'gitBlob' })).rejects.toThrow();
  gitResponses.set(`blobs/${oid}`, { sha: oid, size: 1, encoding: 'utf-8', content: 'a' });
  await expect(broker.handleHosted(origin, { ...base, operation: 'gitBlob' })).rejects.toThrow();
  gitResponses.set(`blobs/${oid}`, { sha: oid, size: 1, encoding: 'base64', content: 'YQ==', url: 'not-returned' });
  expect(await broker.handleHosted(origin, { ...base, operation: 'gitBlob' })).toEqual({ sha: oid, size: 1, encoding: 'base64', content: 'YQ==' });
  expect(calls.filter(call => call.url.includes('api.github.com')).every(call => !call.init.method)).toBe(true);
});
test('Dolt blob parts retain grant, installation and repository authorization on every call', async () => {
  const connection = await login(), origin = 'https://mickmister.github.io', oid = 'a'.repeat(40);

  await broker.handle({ operation: 'selectInstallation', id: connection.id, installationId: 1 });
  await broker.handle({ operation: 'grantOrigin', id: connection.id, origin, subpath: '/app/' });
  const request = { operation: 'gitBlobPart', id: connection.id, installationId: 1, repository: 'mickmister/workspace-storage', workspace: 'workspace-a', namespace: 'dolt', oid, offset: 0, length: 3 };

  gitResponses.set(`blobs/${oid}`, { sha: oid, size: 6, encoding: 'base64', content: 'YWJjZGVm' });
  expect(await broker.handleHosted(origin + '/app/', request)).toMatchObject({ sha: oid, offset: 0, length: 3, content: 'YWJj' });
  expect(await broker.handleHosted(origin + '/app/', { ...request, offset: 3 })).toMatchObject({ content: 'ZGVm' });
  expect(calls.filter(call => call.url.includes(`/git/blobs/${oid}`))).toHaveLength(1);
  await expect(broker.handleHosted(origin + '/sibling/', request)).rejects.toThrow('no approved');
  await expect(broker.handleHosted(origin + '/app/', { ...request, installationId: 2 })).rejects.toThrow('installation changed');
  await expect(broker.handleHosted(origin + '/app/', { ...request, repository: 'other/private' })).rejects.toThrow('not available');
  await broker.handle({ operation: 'revokeOrigin', id: connection.id, origin, subpath: '/app/' });
  await expect(broker.handleHosted(origin + '/app/', request)).rejects.toThrow('no approved');
});
test('review writes recheck exact origin/subpath, installation, repository and authenticated reviewer before mutation', async () => {
  const connection = await login(), origin = 'https://mickmister.github.io';

  await broker.handle({ operation: 'selectInstallation', id: connection.id, installationId: 1 });
  await broker.handle({ operation: 'grantOrigin', id: connection.id, origin, subpath: '/app/' });
  const request = { operation: 'reviewWrite', id: connection.id, installationId: 1, repository: 'mickmister/workspace-storage', workspace: 'workspace-a', text: JSON.stringify({ kind: 'review-response', schema_version: 1, transport: 'workspace-resources', id: 'response-1', reviewer: 'github:999', request: { id: 'request-1', version: 'a'.repeat(40), snapshot: 'b'.repeat(40) }, intent: 'feedback', forms: [], comments: [], progress: [] }), expected: null };

  await expect(broker.handleHosted(origin + '/app/', request)).rejects.toThrow('Contents: read and write');
  permissions.contents = 'write';
  await expect(broker.handleHosted(origin + '/sibling/', request)).rejects.toThrow('no approved');
  await expect(broker.handleHosted(origin + '/app/', { ...request, installationId: 2 })).rejects.toThrow('installation changed');
  await expect(broker.handleHosted(origin + '/app/', { ...request, repository: 'another/private' })).rejects.toThrow('not available');
  await expect(broker.handleHosted(origin + '/app/', request)).rejects.toThrow('another authenticated reviewer');
  expect(calls.filter(call => ['POST', 'PATCH'].includes(call.init.method ?? '') && call.url.includes('/git/'))).toHaveLength(0);
  expect(() => broker.handleHosted(origin + '/app/', { ...request, path: 'documents/workspace/manifest.json' })).toThrow();
});
test('workflow progress is read-only, requires a retained same-reviewer response, and honors grants',async()=>{
  const connection=await login(), origin='https://example.test';

  await broker.handle({operation:'selectInstallation',id:connection.id,installationId:1});
  await broker.handle({operation:'grantOrigin',id:connection.id,origin,subpath:'/app/'});
  const request={operation:'reviewProgress',id:connection.id,installationId:1,repository:'mickmister/workspace-storage',workspace:'workspace-a',resource:'review-requests/request-1/responses/response-1.json',version:'a'.repeat(40)};
  const record=(await store.get(connection.id))!;

  record.reviewDeliveries={[JSON.stringify([request.repository,request.workspace,request.resource,request.version,'github:1'])]:{resource:request.resource,version:request.version,snapshot:'b'.repeat(40),reviewer:'github:1',dispatch:{state:'dispatched'}}};
  await store.put(record);
  apiOverride=url=>url.includes('/repositories?')?Response.json({repositories:[request.repository,'mickmister/gh-agentic-workflows'].map(full_name=>({full_name,private:true,default_branch:'main'}))}):url.includes('/actions/workflows/')?Response.json({workflow_runs:[{id:1,html_url:'https://github.com/mickmister/gh-agentic-workflows/actions/runs/1',event:'workflow_dispatch',head_branch:'vk/46e5-vd-multi-instanc',actor:{id:1},display_title:`QRSPI pilot · ${request.version} · 1`,status:'in_progress',conclusion:null}]}):undefined;
  expect(await broker.handleHosted(origin+'/app/',request)).toMatchObject({state:'running',run:{id:1}});
  const actions=()=>calls.filter(call=>call.url.includes('/actions/'));
  const count=actions().length;

  expect(await broker.handleHosted(origin+'/app/',{...request,version:'c'.repeat(40)})).toMatchObject({state:'unknown'});
  expect(actions()).toHaveLength(count);
  expect(actions().every(call=>!call.init.method||call.init.method==='GET')).toBe(true);
  await expect(broker.handleHosted(origin+'/sibling/',request)).rejects.toThrow('no approved');
  await expect(broker.handleHosted(origin+'/app/',{...request,installationId:2})).rejects.toThrow('installation');
  permissions.actions='none';
  await expect(broker.handleHosted(origin+'/app/',request)).rejects.toThrow('Actions read access');
  expect(actions()).toHaveLength(count);
  await broker.handle({operation:'revokeOrigin',id:connection.id,origin,subpath:'/app/'});
  await expect(broker.handleHosted(origin+'/app/',request)).rejects.toThrow('no approved');
});

test('primary exhaustion persists across broker restart and blocks another App for the same user', async () => {
  const first = await login(), second = await login({ name: 'Another app', appId: 999, clientId: 'OtherClient' });
  const until = clock + 120000;

  apiOverride = url => url.includes('/user/installations?') ? Response.json({ installations: [] }, { headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(until / 1000) } }) : undefined;
  await broker.handle({ operation: 'installations', id: first.id });
  expect((await store.get(second.id))!.apiCooldown!.until).toBe(until + 1000);
  const count = calls.length;
  // A new broker with the same persistent store must not forget the budget.
  const restarted = new Connections(store, vi.fn(async () => { throw new Error('Must not fetch'); }), () => clock);

  await expect(restarted.handle({ operation: 'installations', id: second.id })).rejects.toThrow('No request was sent');
  expect(calls).toHaveLength(count);
  clock = until + 1001; apiOverride = undefined;
  await broker.handle({ operation: 'installations', id: first.id });
  expect((await store.get(first.id))!.apiCooldown).toBeUndefined();
});

test('secondary throttles honor Retry-After, back off repeated errors, and do not retry automatically', async () => {
  const connection = await login();

  apiOverride = url => url.includes('/user/installations?') ? Response.json({ message: 'secondary rate limit' }, { status: 429, headers: { 'retry-after': '90' } }) : undefined;
  const count = calls.length;

  await expect(broker.handle({ operation: 'installations', id: connection.id })).rejects.toThrow('retry after');
  expect(calls).toHaveLength(count + 1);
  const first = (await store.get(connection.id))!.apiCooldown!;

  expect(first.until).toBe(clock + 90000);
  await expect(broker.handle({ operation: 'installations', id: connection.id })).rejects.toThrow('No request was sent');
  expect(calls).toHaveLength(count + 1);
  clock = first.until + 1;
  apiOverride = url => url.includes('/user/installations?') ? Response.json({ message: 'You have exceeded a secondary rate limit.' }, { status: 403 }) : undefined;
  await expect(broker.handle({ operation: 'installations', id: connection.id })).rejects.toThrow('retry after');
  expect((await store.get(connection.id))!.apiCooldown!.until).toBe(clock + 120000);
});

test('conditional membership reads and immutable object reuse save API work without serving revoked access', async () => {
  const connection = await login(), origin = 'https://mickmister.github.io', oid = 'a'.repeat(40);

  await broker.handle({ operation: 'selectInstallation', id: connection.id, installationId: 1 });
  await broker.handle({ operation: 'grantOrigin', id: connection.id, origin });
  let memberships = 0, revoked = false;

  apiOverride = (url, init) => {
    if (!url.includes('/user/installations/1/repositories?')) return;

    memberships++;

    if (revoked) return Response.json({}, { status: 403 });

    if (memberships > 1) {
      expect((init.headers as Record<string, string>)['If-None-Match']).toBe('"repos-v1"');

      return new Response(null, { status: 304 });
    }

    return Response.json({ repositories: [{ full_name: 'mickmister/workspace-storage', private: true, default_branch: 'main' }] }, { headers: { etag: '"repos-v1"' } });
  };

  gitResponses.set(`commits/${oid}`, { sha: oid, tree: { sha: oid } });
  const request = { operation: 'gitCommit', id: connection.id, installationId: 1, repository: 'mickmister/workspace-storage', oid, workspace: 'workspace-a' };

  await broker.handleHosted(origin, request); await broker.handleHosted(origin, request);
  expect(memberships).toBe(2);
  expect(calls.filter(call => call.url.includes(`/git/commits/${oid}`))).toHaveLength(1);
  revoked = true;
  await expect(broker.handleHosted(origin, request)).rejects.toThrow('HTTP 403');
  expect((await store.get(connection.id))!.apiCooldown).toBeUndefined();
});

test('workspace access follows the requested App installation without manual binding or credential fallback', async () => {
  const first = await login();

  oauthResults.push(credentials('other-app'));
  const second = await login({ name: 'Organization App', appId: 999, clientId: 'OtherClient' });
  const origin = 'https://mickmister.github.io', repository = 'mickmister/workspace-storage', workspace = 'workspace-a';

  apiOverride = url => url.includes('/user/installations/2/repositories?') ? Response.json({ repositories: [{ full_name: repository, private: true, default_branch: 'main' }] }) : undefined;

  for (const connection of [first, second]) {
    await broker.handle({ operation: 'selectInstallation', id: connection.id, installationId: connection.appId === defaultClient.appId ? 1 : 2 });
    await broker.handle({ operation: 'grantOrigin', id: connection.id, origin });
  }

  const oid = 'a'.repeat(40);

  gitResponses.set(`commits/${oid}`, { sha: oid, tree: { sha: oid } });
  const request = { operation: 'gitCommit', repository, workspace, oid };

  await broker.handleHosted(origin, { ...request, id: first.id, installationId: 1 });
  await broker.handleHosted(origin, { ...request, id: second.id, installationId: 2 });
  expect(calls.filter(call => call.url.endsWith(`/git/commits/${oid}`)).map(call => (call.init.headers as Record<string, string>).Authorization)).toEqual(['Bearer ghu_access_one', 'Bearer ghu_access_other-app']);
  await broker.handle({ operation: 'revokeOrigin', id: first.id, origin });
  const count = calls.length;

  await expect(broker.handleHosted(origin, { ...request, id: first.id, installationId: 1 })).rejects.toThrow('not approved');
  expect(calls).toHaveLength(count);
  expect(() => broker.handle({ operation: 'bindWorkspace', id: second.id, repository, workspace })).toThrow();
});

test('same App supports two workspace access routes; changed installation provenance is rejected', async () => {
  const first = await login(), second = await login();
  const origin = 'https://mickmister.github.io', repository = 'mickmister/workspace-storage';

  apiOverride = url => {
    if (url.includes('/user/installations?')) return Response.json({ installations: [
      { id: 1, app_id: defaultClient.appId, account: { login: 'personal' }, permissions },
      { id: 3, app_id: defaultClient.appId, account: { login: 'organization' }, permissions },
    ] });

    if (url.includes('/user/installations/3/repositories?')) return Response.json({ repositories: [{ full_name: repository, private: true, default_branch: 'main' }] });
  };

  const oid = 'a'.repeat(40);

  gitResponses.set(`commits/${oid}`, { sha: oid, tree: { sha: oid } });

  for (const [connection, installationId, workspace] of [[first, 1, 'personal-work'], [second, 3, 'organization-work']] as const) {
    await broker.handle({ operation: 'selectInstallation', id: connection.id, installationId });
    await broker.handle({ operation: 'grantOrigin', id: connection.id, origin });
    expect(await broker.handleHosted(origin, { operation: 'gitCommit', id: connection.id, installationId, repository, workspace, oid })).toMatchObject({ sha: oid });
  }

  await broker.handle({ operation: 'selectInstallation', id: second.id, installationId: 1 });
  const count = calls.length;

  await expect(broker.handleHosted(origin, { operation: 'gitCommit', id: second.id, installationId: 3, repository, workspace: 'organization-work', oid })).rejects.toThrow('installation changed');
  expect(calls).toHaveLength(count);
});
