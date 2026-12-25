import { describe, expect, it } from 'vitest';
import { Connections, type ConnectionRecord, type PublicConnection } from '../src/connections';
import { MobileConnectionStore } from '../src/mobile-connection-store';
import { MobileGitHub } from '../src/mobile-github';
import { grantForEntry, MobileFixtureBroker } from '../src/mobile-protocol';
import { deploymentScope, bookmarkTarget } from '../src/mobile-settings';

const entry = 'https://pages.example/approved/app/index.html';
const context = { documentId: 'native-document', documentURL: entry, isMainFrame: true };
const id = '11111111-1111-4111-8111-111111111111';
const record = (): ConnectionRecord => ({ id, name: 'My chosen App', appId: 123, clientId: 'IvExample', user: { id: 1, login: 'owner' }, installation: { id: 7, account: 'owner' }, hostedGrants: [grantForEntry(entry)], tokens: { accessToken: 'ghu_native_secret', refreshToken: 'ghr_native_secret', expiresAt: 1e12, refreshExpiresAt: 2e12 } });

function storage() {
  const metadata = new Map<string, string>(), secrets = new Map<string, string>();
  let failMetadata = false, failVault = false;
  const plain = { async getItem(key: string) { return metadata.get(key) ?? null; }, async setItem(key: string, value: string) { if (failMetadata) throw new Error('disk failure');

      metadata.set(key, value); } };
  const secure = { async getItem(key: string) { if (failVault) throw new Error('locked');

      return secrets.get(key) ?? null; }, async setItem(key: string, value: string) { if (failVault) throw new Error('locked');

      secrets.set(key, value); }, async removeItem(key: string) { secrets.delete(key); } };

  return { metadata, secrets, store: new MobileConnectionStore(plain, secure, () => crypto.randomUUID()), restart: () => new MobileConnectionStore(plain, secure, () => crypto.randomUUID()), failMetadata: (value: boolean) => { failMetadata = value; }, failVault: (value: boolean) => { failVault = value; } };
}

function github(store: MobileConnectionStore) {
  let clock = 1000;
  const calls: { url: string; init: RequestInit }[] = [];
  let before: ((url: string) => Promise<void>) | undefined;
  const engine = new Connections(store, async (input, init = {}) => {
    const url = String(input);

    calls.push({ url, init }); await before?.(url);

    if (url.endsWith('/device/code')) return Response.json({ device_code: 'private_device_code', user_code: 'USER-CODE', verification_uri: 'https://github.com/login/device', expires_in: 900, interval: 5 });

    if (url.endsWith('/oauth/access_token')) return Response.json({ access_token: 'ghu_rotated', refresh_token: 'ghr_rotated', token_type: 'bearer', expires_in: 28800, refresh_token_expires_in: 15897600 });

    if (url.endsWith('/user')) return Response.json({ id: 1, login: 'owner' });

    if (url.includes('/user/installations?')) return Response.json({ installations: [{ id: 7, app_id: 123, account: { login: 'owner' }, permissions: { contents: 'read', metadata: 'read' } }] });

    if (url.includes('/user/installations/7/repositories?')) return Response.json({ repositories: [{ full_name: 'owner/private', private: true, default_branch: 'main' }] });

    if (url.includes('/matching-refs/beads/')) return Response.json([{ ref: 'refs/beads/workspace', object: { sha: 'b'.repeat(40), type: 'commit' } }]);

    if (url.includes('/matching-refs/')) return Response.json([{ ref: 'refs/documents/workspace', object: { sha: 'a'.repeat(40), type: 'commit' } }]);

    if (url.endsWith('/graphql')) return Response.json({ data: { viewer: { login: 'owner' } } });

    throw new Error('Unexpected fixture route');
  }, () => clock);
  const host = new MobileGitHub(engine);
  const broker = new MobileFixtureBroker(undefined, host);

  broker.activate(context);
  const call = (params: object, native = context) => broker.handleAsync(native, JSON.stringify({ jsonrpc: '2.0', id: 'test_1', method: 'github.request', params }));

  return { engine, host, broker, call, calls, time: (value: number) => { clock = value; }, before: (value: typeof before) => { before = value; } };
}

describe('native GitHub credential persistence', () => {
  it.each(['https://pages.example', 'https://pages.example/apps'])('shares one native GitHub connection between bookmarked apps in scope %s', async scope => {
    const scopeURL = deploymentScope(scope), grant = grantForEntry(scopeURL);
    const disk = storage();

    await disk.store.put({ ...record(), hostedGrants: [] });
    const app = github(disk.store);

    await app.host.settings({ operation: 'grantOrigin', id, ...grant });

    for (const path of ['one/?workspace=a#/chat', 'two/#/documents']) {
      const documentURL = bookmarkTarget(scopeURL, scopeURL + path);
      const native = { documentId: crypto.randomUUID(), documentURL, isMainFrame: true };

      app.broker.invalidate(); app.broker.activate(native);
      const result = await app.call({ operation: 'connections' }, native);

      expect(result.result).toMatchObject([{ id, appId: 123 }]);
      expect(JSON.stringify(result)).not.toMatch(/ghu_|ghr_/);
    }

    const outside = { documentId: crypto.randomUUID(), documentURL: 'https://elsewhere.example/apps/one/', isMainFrame: true };

    app.broker.invalidate(); app.broker.activate(outside);
    expect((await app.call({ operation: 'connections' }, outside)).error).toBeDefined();
    expect((await disk.store.get(id))?.hostedGrants).toEqual([grant]);
  });
  it('advertises and authorizes native serving-pack refs through the existing mobile Git bridge', async () => {
    const disk = storage();

    await disk.store.put(record()); const app = github(disk.store);

    expect((await app.call({ operation: 'discover' })).result).toMatchObject({ capabilities: expect.arrayContaining(['beadsServingPacks']) });
    const request = { operation: 'gitRefs', id, installationId: 7, repository: 'owner/private', namespace: 'dolt', prefix: 'beads/' };

    expect((await app.call(request)).result).toMatchObject([{ ref: 'refs/beads/workspace' }]);
    await app.host.settings({ operation: 'revokeOrigin', id, ...grantForEntry(entry) });
    expect((await app.call(request)).error).toBeDefined();
  });
  it('keeps device codes/tokens out of metadata, survives restart, rotates and removes only the chosen connection', async () => {
    const disk = storage(), app = github(disk.store);
    const added = await app.host.settings({ operation: 'add', name: 'User configured', appId: 123, clientId: 'IvChosenByUser' }) as PublicConnection;
    const started = await app.host.settings({ operation: 'start', id: added.id });

    expect(JSON.stringify(started)).toContain('USER-CODE');
    expect(JSON.stringify(started)).not.toContain('private_device_code');
    expect([...disk.metadata.values()].join('')).not.toMatch(/private_device_code|ghu_|ghr_/);
    expect([...disk.secrets.values()].join('')).toContain('private_device_code');
    app.time(6000); await app.host.settings({ operation: 'poll', id: added.id });
    await app.host.settings({ operation: 'selectInstallation', id: added.id, installationId: 7 });
    await app.host.settings({ operation: 'grantOrigin', id: added.id, ...grantForEntry(entry) });
    const restored = github(disk.restart());
    const response = await restored.call({ operation: 'repositories', id: added.id });

    expect(response.result).toMatchObject([{ full_name: 'owner/private', private: true }]);
    expect(JSON.stringify(response)).not.toMatch(/ghu_|ghr_|private_device/);
    const second = { ...record(), id: crypto.randomUUID() };

    await disk.store.put(second);
    const beforeRotation = [...disk.secrets.keys()];

    await app.host.settings({ operation: 'refresh', id: added.id });
    expect(beforeRotation.filter(key => disk.secrets.has(key))).toHaveLength(1); // second connection only
    await app.host.settings({ operation: 'disconnect', id: added.id });
    expect((await disk.restart().get(added.id))?.tokens).toBeUndefined();
    expect((await disk.restart().get(added.id))?.hostedGrants ?? []).toEqual([]);
    expect((await disk.restart().get(second.id))?.tokens?.accessToken).toBe('ghu_native_secret');
    expect([...disk.metadata.values()].join('')).not.toMatch(/private_device_code|ghu_|ghr_/);
    await app.host.settings({ operation: 'remove', id: second.id });
    expect(disk.secrets.size).toBe(0);
  });
  it('does not commit a broken pointer or fall back to plaintext when secure/metadata writes fail', async () => {
    const disk = storage();

    await disk.store.put(record());
    const committed = [...disk.secrets.entries()];

    disk.failMetadata(true);
    await expect(disk.store.put({ ...record(), tokens: { ...record().tokens!, accessToken: 'replacement' } })).rejects.toThrow('commit');
    expect([...disk.secrets.entries()]).toEqual(committed);
    disk.failMetadata(false); disk.failVault(true);
    await expect(disk.store.put(record())).rejects.toThrow('locked');
    await expect(disk.store.all()).rejects.toThrow('locked');
    expect([...disk.metadata.values()].join('')).not.toContain('ghu_');
    disk.failVault(false); expect((await disk.restart().get(id))?.tokens?.accessToken).toBe('ghu_native_secret');
    await expect(disk.store.put({ ...record(), tokens: { ...record().tokens!, accessToken: 'x'.repeat(2000) } })).rejects.toThrow('secure storage limits');
  });
  it('requires fresh sign-in and grants when backup metadata has no keystore secret', async () => {
    const disk = storage();

    await disk.store.put(record()); disk.secrets.clear();
    const recovered = await disk.restart().get(id);

    expect(recovered).toMatchObject({ id, hostedGrants: [], origins: [] });
    expect(recovered?.tokens).toBeUndefined(); expect(recovered?.installation).toBeUndefined();
  });
});

describe('scoped native GitHub bridge', () => {
  it('allows bounded context reads through shared actor validation, but rejects GraphQL mutations, changed identities and outside repositories', async () => {
    const disk = storage();

    await disk.store.put(record()); const app = github(disk.store);

    expect((await app.call({ operation: 'discover' })).result).toMatchObject({ capabilities: expect.arrayContaining(['agentGraphql', 'agentTree', 'agentBlob']) });
    const request = { operation: 'agentGraphql', id, installationId: 7, userId: 1, query: 'query { viewer { login } }', variables: {} };

    expect((await app.call(request)).result).toMatchObject({ data: { viewer: { login: 'owner' } } });
    const requests = app.calls.filter(call => call.url.endsWith('/graphql')).length;

    expect((await app.call({ ...request, query: 'mutation { deleteRepository(input:{repositoryId:"x"}) { clientMutationId } }' })).error).toBeDefined();
    expect((await app.call({ ...request, userId: 2 })).error).toBeDefined();
    expect(app.calls.filter(call => call.url.endsWith('/graphql'))).toHaveLength(requests);
    expect((await app.call({ operation: 'agentBlob', id, installationId: 7, userId: 1, repository: 'owner/outside', oid: 'a'.repeat(40) })).error).toBeDefined();
    await app.host.settings({ operation: 'revokeOrigin', id, ...grantForEntry(entry) });
    expect((await app.call(request)).error).toBeDefined();
  });
  it('keeps GitHub approval independent and rejects page settings, arbitrary operations, forged scopes and subframes', async () => {
    const disk = storage();

    await disk.store.put({ ...record(), hostedGrants: [] });
    const app = github(disk.store);

    app.broker.approve(grantForEntry(entry)); app.broker.approveStorage(grantForEntry(entry));
    expect((await app.call({ operation: 'connections' })).error?.message).toContain('no approved connections');
    await app.host.settings({ operation: 'grantOrigin', id, ...grantForEntry(entry) });
    const connections = await app.call({ operation: 'connections' });

    expect(connections.result).toMatchObject([{ id, name: 'My chosen App' }]);
    expect(JSON.stringify(connections)).not.toMatch(/ghu_|ghr_/);
    const discovery = await app.call({ operation: 'discover' });

    expect(discovery.result).toHaveProperty('capabilities', expect.arrayContaining(['reviewWrite', 'qrspiProcessReview', 'qrspiWorkflowProgress', 'mobileReviewTransfer']));
    for (const request of [{ operation: 'start', id }, { operation: 'grantOrigin', id, origin: 'https://evil.example' }, { operation: 's3Connections' }, { operation: 'connections', origin: 'https://evil.example' }]) expect((await app.call(request)).error).toBeDefined();
    expect((await app.call({ operation: 'connections' }, { ...context, isMainFrame: false })).error).toBeDefined();
    const other = { ...context, documentURL: 'https://pages.example/sibling/index.html' };

    app.broker.activate(other);
    expect((await app.call({ operation: 'connections' }, other)).error).toBeDefined();
    app.broker.activate(context);
    await app.host.settings({ operation: 'revokeOrigin', id, ...grantForEntry(entry) });
    expect((await app.call({ operation: 'repositories', id })).error).toBeDefined();
  });
  it('suppresses in-flight results immediately when access is revoked', async () => {
    const disk = storage();

    await disk.store.put(record()); const app = github(disk.store);
    let release!: () => void, started!: () => void;
    const entered = new Promise<void>(resolve => { started = resolve; });

    app.before(async url => { if (url.includes('/repositories?')) { started(); await new Promise<void>(resolve => { release = resolve; }); } });
    const read = app.call({ operation: 'repositories', id });

    await entered;
    const revoke = app.host.settings({ operation: 'revokeOrigin', id, ...grantForEntry(entry) });

    release(); expect((await read).error?.message).toContain('changed'); await revoke;
    expect((await app.call({ operation: 'connections' })).error).toBeDefined();
  });
  it.each(['navigation', 'same-document resume'])('rejects queued reads after %s and never sends their GitHub HTTP request', async change => {
    const disk = storage();

    await disk.store.put(record()); const app = github(disk.store);
    let release!: () => void, started!: () => void;
    const entered = new Promise<void>(resolve => { started = resolve; });

    app.before(async url => { if (url.endsWith('/oauth/access_token')) { started(); await new Promise<void>(resolve => { release = resolve; }); } });
    const refresh = app.host.settings({ operation: 'refresh', id });

    await entered;
    const read = app.call({ operation: 'repositories', id });

    app.broker.invalidate();

    if (change === 'same-document resume') app.broker.activate(context);

    release(); await refresh;
    expect((await read).error?.message).toContain('changed');
    expect(app.calls.some(call => call.url.includes('/repositories?'))).toBe(false);
  });
  it('rotates expired credentials in secure storage before serving a private read', async () => {
    const disk = storage();

    await disk.store.put({ ...record(), tokens: { ...record().tokens!, expiresAt: 0 } }); const app = github(disk.store);

    expect((await app.call({ operation: 'repositories', id })).result).toMatchObject([{ private: true }]);
    expect((app.calls.find(call => call.url.includes('/repositories?'))!.init.headers as Record<string, string>).Authorization).toBe('Bearer ghu_rotated');
    expect((await disk.restart().get(id))?.tokens?.refreshToken).toBe('ghr_rotated'); expect(disk.secrets.size).toBe(1);
  });
  it('makes native GitHub available without release configuration while requiring explicit grants', async () => {
    const disk = storage();

    await disk.store.put({ ...record(), hostedGrants: [] }); const app = github(disk.store);

    expect(await app.host.settings({ operation: 'list' })).toMatchObject([{ id }]);
    expect((await app.call({ operation: 'connections' })).error?.message).toContain('no approved connections');
    await app.host.settings({ operation: 'grantOrigin', id, ...grantForEntry(entry) });
    expect((await app.call({ operation: 'discover' })).result).toHaveProperty('capabilities', expect.arrayContaining(['connections']));
    expect((await app.call({ operation: 'connections' })).result).toMatchObject([{ id }]);
    await app.host.settings({ operation: 'disconnect', id });
    expect(app.calls).toHaveLength(0); expect(disk.secrets.size).toBe(0);
  });
  it('does not disclose credential fragments in parser or OS error diagnostics', async () => {
    const disk = storage();

    await disk.store.put(record()); const app = github(disk.store);

    for (const key of disk.secrets.keys()) disk.secrets.set(key, 'ghu_corrupt_private_secret');
    const response = await app.call({ operation: 'connections' });

    expect(response.error?.message).toContain('unavailable');
    expect(JSON.stringify(response)).not.toContain('ghu_'); expect(app.calls).toHaveLength(0);
  });
});
