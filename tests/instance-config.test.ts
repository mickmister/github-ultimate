import { afterEach, expect, test, vi } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  compileInstanceDescriptor, INSTANCE_CONFIG_MAX_BYTES, instanceDescriptorUrl,
  loadInstanceDescriptor, parseInstanceDescriptor, type InstanceDescriptor,
} from '../src/instance-config';

const pin = (n = 'a') => `sha256:${n.repeat(64)}`;
function descriptor(): InstanceDescriptor {
  return {
    schema: 'alohak-instance/v1', instanceId: 'private-team', configurationRevision: pin(),
    application: { origin: 'https://app.example.test', basePath: '/team/pi-web/', release: pin(), composition: pin() },
    authority: { issuer: 'https://identity.example.test', audience: 'private-team', profile: 'personal' },
    forge: { kind: 'gitea', webOrigin: 'https://git.example.test', apiBase: 'https://git.example.test/api/v1' },
    workspaceStore: { id: 'workspace-one', adapter: 'nugs-s3', endpoint: 'https://objects.example.test/', region: 'local', bucket: 'private', prefix: 'workspaces/one/', addressing: 'path' },
    execution: { repository: 'team/workflows', entry: '.github/workflows/workflow-process.yml', runtimeRelease: pin(), catalog: pin() },
    inference: { connectionProfile: 'chatgpt', requiredCapability: 'chatgpt-plan-responses' },
  };
}
const directories: string[] = [];
afterEach(async () => { await Promise.all(directories.splice(0).map(path => rm(path, { recursive: true, force: true }))); });

test('compiles a credential-free standalone configuration without hosted defaults', () => {
  const input = descriptor();
  const text = compileInstanceDescriptor(input);
  expect(parseInstanceDescriptor(text)).toEqual(input);
  expect(compileInstanceDescriptor(Object.fromEntries(Object.entries(input).reverse()))).toBe(text);
  expect(text).not.toMatch(/github\.com|mickmister/);
  expect(instanceDescriptorUrl(input.application)).toBe('https://app.example.test/team/pi-web/instance.json');
});

test('rejects secrets, placeholders, mutable pins, unsafe paths and origin pairings without echoing input', () => {
  const cases = [
    { schema: 'alohak-instance/v2' }, { instanceId: '<installation>' }, { configurationRevision: 'main' },
    { secretAccessKey: 'do-not-echo-this-secret' },
    { authority: { ...descriptor().authority, token: 'do-not-echo-this-secret' } },
    ...['http://app.example.test', 'https://user:do-not-echo-this-secret@app.example.test', 'https://app.example.test/', 'https://app.example.test?token=secret']
      .map(origin => ({ application: { ...descriptor().application, origin } })),
    ...['/team', '/team//', '/team/../', '/team/%2e%2e/', '//team/', '/team\\escape/']
      .map(basePath => ({ application: { ...descriptor().application, basePath } })),
    { forge: { ...descriptor().forge, apiBase: 'https://other.example.test/api/v1' } },
    { workspaceStore: { ...descriptor().workspaceStore, prefix: 'workspaces/../other/' } },
    { execution: { ...descriptor().execution, entry: '../outside.yml' } },
    { execution: { ...descriptor().execution, runtimeRelease: 'latest' } },
  ];
  for (const change of cases) {
    expect(() => compileInstanceDescriptor({ ...descriptor(), ...change })).toThrow('Invalid private-instance descriptor.');
  }
  expect(() => parseInstanceDescriptor('{"secret":"do-not-echo-this-secret"')).toThrow('Invalid private-instance JSON.');
  expect(() => parseInstanceDescriptor(' '.repeat(INSTANCE_CONFIG_MAX_BYTES + 1))).toThrow('size limit');
});

test('supports the explicit public GitHub API pairing without allowing arbitrary separate API origins', () => {
  const config = descriptor();
  config.forge = { kind: 'github', webOrigin: 'https://github.com', apiBase: 'https://api.github.com/' };
  expect(parseInstanceDescriptor(compileInstanceDescriptor(config))).toEqual(config);
});

test('loads only from approved application root on nested routes, without cookies, redirects or cached grants', async () => {
  const approved = descriptor();
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(new Response(compileInstanceDescriptor(approved)));
  const result = await loadInstanceDescriptor({ approved, pageUrl: 'https://app.example.test/team/pi-web/reviews/one?view=full#/form', fetch });
  expect(result).toEqual(approved);
  expect(fetch).toHaveBeenCalledWith('https://app.example.test/team/pi-web/instance.json', expect.objectContaining({
    credentials: 'omit', cache: 'no-store', redirect: 'error', headers: { Accept: 'application/json' },
  }));
  for (const pageUrl of ['https://other.example.test/team/pi-web/', 'https://app.example.test/team/pi-web-other/', 'https://app.example.test/team/pi-web/%2foutside']) {
    fetch.mockClear();
    await expect(loadInstanceDescriptor({ approved, pageUrl, fetch })).rejects.toThrow('outside');
    expect(fetch).not.toHaveBeenCalled();
  }
});

test('rejects changed issuer, workspace, release and revision; update/rollback requires explicit approval', async () => {
  const approved = descriptor();
  const pageUrl = `${approved.application.origin}${approved.application.basePath}`;
  const altered = [
    { authority: { ...approved.authority, issuer: 'https://other.example.test' } },
    { workspaceStore: { ...approved.workspaceStore, id: 'workspace-two' } },
    { application: { ...approved.application, release: pin('b') } },
    { configurationRevision: pin('b') },
  ];
  for (const change of altered) {
    const next = { ...approved, ...change };
    const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async () => new Response(compileInstanceDescriptor(next)));
    await expect(loadInstanceDescriptor({ approved, pageUrl, fetch })).rejects.toThrow('does not match');
    await expect(loadInstanceDescriptor({ approved: next, pageUrl, fetch })).resolves.toEqual(next);
    fetch.mockImplementation(async () => new Response(compileInstanceDescriptor(approved)));
    await expect(loadInstanceDescriptor({ approved: next, pageUrl, fetch })).rejects.toThrow('does not match');
    await expect(loadInstanceDescriptor({ approved, pageUrl, fetch })).resolves.toEqual(approved);
  }
});

test('fails closed on missing, oversized, redirected or malformed data without fallback requests', async () => {
  const approved = descriptor();
  const pageUrl = `${approved.application.origin}${approved.application.basePath}`;
  const redirected = new Response('{}');
  Object.defineProperty(redirected, 'redirected', { value: true });
  const cases = [
    new Response('', { status: 404 }), redirected,
    new Response('{}', { headers: { 'content-length': String(INSTANCE_CONFIG_MAX_BYTES + 1) } }),
    new Response(' '.repeat(INSTANCE_CONFIG_MAX_BYTES + 1)),
    new Response(new Uint8Array([0xff])), new Response('<html>not json</html>'),
  ];
  for (const response of cases) {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(response);
    await expect(loadInstanceDescriptor({ approved, pageUrl, fetch })).rejects.toThrow();
    expect(fetch).toHaveBeenCalledTimes(1);
  }
});

test('compiler CLI emits exact validated bytes and refuses overwrite or invalid input', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'instance-config-'));
  directories.push(directory);
  const input = join(directory, 'source.json'), output = join(directory, 'instance.json');
  await writeFile(input, JSON.stringify(descriptor()));
  const args = ['--experimental-strip-types', 'cli/instance-config.ts', input, output];
  execFileSync(process.execPath, args, { stdio: 'pipe' });
  expect(await readFile(output, 'utf8')).toBe(compileInstanceDescriptor(descriptor()));
  expect(spawnSync(process.execPath, args).status).toBe(1);
  await writeFile(input, '{"secret":"do-not-echo-this-secret"}');
  const invalidOutput = join(directory, 'invalid.json');
  const invalid = spawnSync(process.execPath, [...args.slice(0, -1), invalidOutput], { encoding: 'utf8' });
  expect(invalid.status).toBe(1);
  expect(invalid.stderr).not.toContain('do-not-echo-this-secret');
  await expect(readFile(invalidOutput)).rejects.toThrow();
});
