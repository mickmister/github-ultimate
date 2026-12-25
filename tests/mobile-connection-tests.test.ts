import { expect, test, vi } from 'vitest';
import { testMobileConnection } from '../src/mobile-connection-tests';
import { S3Connections, type S3ConnectionRecord } from '../src/s3-connections';
import { InferenceConnections, type InferenceRecord } from '../src/inference-connections';
import { MobilePi } from '../src/mobile-pi';
import { MobileGitHub } from '../src/mobile-github';
import { Connections, type ConnectionRecord, type PublicConnection } from '../src/connections';
import { VdConnections, type VdRecord } from '../src/vd-connections';
import { mobileS3Sign } from '../src/mobile-s3-sign';
import { CHATGPT_INFERENCE_URL } from '../src/chatgpt-auth';

const grant = { origin: 'https://apps.example', subpath: '/apps/' };

function memory<T extends { id: string }>(record: T) {
  const records = new Map([[record.id, structuredClone(record)]]);

  return { all: async () => structuredClone([...records.values()]), get: async (id: string) => structuredClone(records.get(id)), put: async (next: T) => { records.set(next.id, structuredClone(next)); }, remove: async (id: string) => { records.delete(id); } };
}

function fixture() {
  const s3: S3ConnectionRecord = { id: crypto.randomUUID(), revision: crypto.randomUUID(), name: 'R2', endpoint: 'https://account.r2.cloudflarestorage.com', bucket: 'chats', prefix: 'pilot/', region: 'auto', addressing: 'path', accessKeyId: 'PRIVATE_ACCESS', secretAccessKey: 'PRIVATE_SECRET', allowRead: true, allowUpload: true, allowOverwrite: false, hostedGrants: [grant] };
  const inference: InferenceRecord = { id: crypto.randomUUID(), revision: crypto.randomUUID(), name: 'Model', url: 'https://inference.example/v1/chat/completions', model: 'model-a', headers: [{ name: 'Authorization', value: 'PRIVATE_HEADER' }], hostedGrants: [grant] };
  const gh: ConnectionRecord = { id: crypto.randomUUID(), name: 'GitHub', appId: 123, clientId: 'IvApp', installation: { id: 7, account: 'owner' }, user: { id: 1, login: 'owner' }, hostedGrants: [grant], tokens: { accessToken: 'ghu_PRIVATE', refreshToken: 'ghr_PRIVATE', expiresAt: Date.now() + 600000, refreshExpiresAt: Date.now() + 6000000 } };
  const vd: VdRecord = { id: crypto.randomUUID(), revision: crypto.randomUUID(), name: 'VD', origin: 'https://vd.example', headers: [{ name: 'Authorization', mode: 'secret', value: 'VD_PRIVATE' }], hostedGrants: [grant] };
  const s3Store = memory(s3), inferenceStore = memory(inference), ghStore = memory(gh), vdStore = { ...memory(vd), delivery: async () => undefined, saveDelivery: async () => {} };
  const objects = new Map([['pilot/existing.json', '{}']]);
  const s3Fetch = vi.fn<typeof fetch>(async input => {
    const request = input as Request, url = new URL(request.url);

    if (url.searchParams.get('list-type') === '2') return new Response('<ListBucketResult><IsTruncated>false</IsTruncated><Contents><Key>pilot/existing.json</Key><Size>2</Size></Contents></ListBucketResult>');

    const key = decodeURIComponent(url.pathname.slice('/chats/'.length));

    if (request.method === 'PUT') { objects.set(key, await request.text());

      return new Response(null); }

    return objects.has(key) ? new Response(objects.get(key)) : new Response(null, { status: 404 });
  });
  const inferenceFetch = vi.fn<typeof fetch>(async () => new Response('data: {"choices":[{"delta":{"content":"OK"}}]}\n\n', { headers: { 'content-type': 'text/event-stream' } }));
  const githubFetch = vi.fn<typeof fetch>(async input => String(input).includes('/repositories?') ? Response.json({ repositories: [{ full_name: 'owner/workspace-storage', private: true, default_branch: 'main' }] }) : Response.json({ installations: [{ id: 7, app_id: 123, account: { login: 'owner' }, permissions: { contents: 'read', metadata: 'read' } }] }));
  const vdFetch = vi.fn<typeof fetch>(async () => Response.json({ success: true, data: [{ id: 'workspace-a' }] }));
  const pi = new MobilePi(new S3Connections(s3Store, s3Fetch, undefined, undefined, undefined, mobileS3Sign), new InferenceConnections(inferenceStore, inferenceFetch));

  return { s3, inference, gh, vd, s3Store, inferenceStore, objects, s3Fetch, inferenceFetch, githubFetch, vdFetch, services: { pi, github: new MobileGitHub(new Connections(ghStore, githubFetch)), vd: new VdConnections(vdStore, vdFetch), newId: () => crypto.randomUUID() } };
}

test('R2 native tests use ListObjectsV2 and verify reads without writing by default', async () => {
  const f = fixture(), before = JSON.stringify(await f.s3Store.all());
  const checks = await testMobileConnection(f.services, { kind: 's3', connection: f.s3 }, grant);

  expect(checks.map(item => [item.name, item.status])).toEqual([['Deployment grant', 'PASS'], ['S3 ListObjectsV2', 'PASS'], ['S3 object read', 'PASS'], ['S3 save/readback', 'SKIP']]);
  expect(f.s3Fetch.mock.calls.every(([request]) => (request as Request).method === 'GET')).toBe(true);
  expect(f.s3Fetch.mock.calls.every(([request]) => !new URL((request as Request).url).searchParams.has('versions'))).toBe(true);
  expect(JSON.stringify(checks)).not.toMatch(/PRIVATE_ACCESS|PRIVATE_SECRET/);
  expect(JSON.stringify(await f.s3Store.all())).toBe(before);
});

test('explicit S3 save test creates one fresh diagnostic key, retains the condition and verifies bytes', async () => {
  const f = fixture();
  const checks = await testMobileConnection(f.services, { kind: 's3', connection: f.s3 }, grant, true);

  expect(checks.every(item => item.status === 'PASS')).toBe(true);
  const writes = f.s3Fetch.mock.calls.map(([request]) => request as Request).filter(request => request.method === 'PUT');

  expect(writes).toHaveLength(1);
  expect(writes[0].headers.get('If-None-Match')).toBe('*');
  expect(writes[0].url).toContain('/pilot/.alohak-connection-tests/');
  expect(f.objects.get('pilot/existing.json')).toBe('{}');
  expect([...f.objects.values()]).toContain('{"alohakConnectionTest":true}');
});

test('S3 failures identify the failed operation and recognized provider code without reflected secrets or retries', async () => {
  const f = fixture();

  f.s3Fetch.mockImplementation(async () => new Response('<Error><Code>NotImplemented</Code><Header>Transfer-Encoding</Header><Message>PRIVATE_SECRET</Message></Error>', { status: 501 }));
  const checks = await testMobileConnection(f.services, { kind: 's3', connection: f.s3 }, grant);

  expect(checks.find(item => item.name === 'S3 ListObjectsV2')).toMatchObject({ status: 'FAIL', detail: expect.stringContaining('ListObjectsV2 (NotImplemented)') });
  expect(JSON.stringify(checks)).toContain('transfer-encoding');
  expect(JSON.stringify(checks)).not.toContain('PRIVATE_SECRET');
  expect(f.s3Fetch).toHaveBeenCalledTimes(1);
});

test('missing grants are distinguished from provider failure and do not make S3/inference requests', async () => {
  const f = fixture(), wrong = { origin: grant.origin, subpath: '/other/' };

  for (const target of [{ kind: 's3' as const, connection: f.s3 }, { kind: 'inference' as const, connection: f.inference }]) {
    const checks = await testMobileConnection(f.services, target, wrong);

    expect(checks.map(check => check.status)).toEqual(['FAIL', 'SKIP']);
  }

  expect(f.s3Fetch).not.toHaveBeenCalled(); expect(f.inferenceFetch).not.toHaveBeenCalled();
});

test('stale public connection metadata cannot bypass a revoked S3 deployment grant', async () => {
  const f = fixture();

  await f.services.pi.s3.handle({ operation: 'revokeOrigin', id: f.s3.id, ...grant });
  const checks = await testMobileConnection(f.services, { kind: 's3', connection: f.s3 }, grant);

  expect(checks.find(item => item.name === 'S3 ListObjectsV2')).toMatchObject({ status: 'FAIL', detail: expect.stringContaining('not approved') });
  expect(f.s3Fetch).not.toHaveBeenCalled();
});

test('native connection tests use the retained page URL rather than accidentally testing the scope root', async () => {
  const f = fixture(), originScope = { origin: grant.origin, subpath: '/' };
  const checks = await testMobileConnection(f.services, { kind: 's3', connection: f.s3 }, originScope, false, () => true, grant.origin + '/apps/pi-web/?workspace=one');

  expect(checks.find(item => item.name === 'S3 ListObjectsV2')?.status).toBe('PASS');
});

test('unknown provider error strings and oversized error bodies are not displayed', async () => {
  for (const body of ['<Error><Code>PRIVATE_SECRET</Code><Header>PRIVATE_ACCESS</Header></Error>', 'PRIVATE_SECRET'.repeat(2000)]) {
    const f = fixture();

    f.s3Fetch.mockImplementation(async () => new Response(body, { status: 501 }));
    const checks = await testMobileConnection(f.services, { kind: 's3', connection: f.s3 }, grant);

    expect(checks.find(item => item.name === 'S3 ListObjectsV2')).toMatchObject({ status: 'FAIL', detail: expect.stringContaining('HTTP 501 during ListObjectsV2') });
    expect(JSON.stringify(checks)).not.toMatch(/PRIVATE_SECRET|PRIVATE_ACCESS/);
    expect(f.s3Fetch).toHaveBeenCalledTimes(1);
  }
});

test('GitHub diagnostic checks real authorization, repositories and deployment discovery independently', async () => {
  const f = fixture();
  const connection = (await f.services.github.settings({ operation: 'list' }) as PublicConnection[])[0];
  const checks = await testMobileConnection(f.services, { kind: 'github', connection }, grant);

  expect(checks.every(item => item.status !== 'FAIL')).toBe(true);
  expect(checks.find(item => item.name === 'Workspace context')).toMatchObject({ status: 'SKIP', detail: expect.stringContaining('Settings → Runs') });
  expect(checks.map(item => item.name)).toContain('WebView GitHub discovery');
  expect(f.githubFetch).toHaveBeenCalledTimes(2);
  expect(JSON.stringify(checks)).not.toContain('ghu_PRIVATE');
  const missing = await testMobileConnection(f.services, { kind: 'github', connection: { ...connection, installation: undefined } }, grant);

  expect(missing.find(item => item.name === 'Repositories')).toMatchObject({ status: 'FAIL', detail: expect.stringContaining('No installation selected') });
});

test('inference test verifies actual model output and cancels its stream without returning output or headers', async () => {
  const f = fixture();
  const checks = await testMobileConnection(f.services, { kind: 'inference', connection: f.inference }, grant);

  expect(checks.every(item => item.status === 'PASS')).toBe(true);
  expect(f.inferenceFetch).toHaveBeenCalledTimes(1);
  const payload = JSON.parse(String(f.inferenceFetch.mock.calls[0][1]?.body));

  expect(payload).toMatchObject({ model: 'model-a', stream: true, max_tokens: 8, store: false });
  expect(JSON.stringify(checks)).not.toContain('PRIVATE_HEADER');
  expect((await f.services.pi.inference.nativeDetails())[0]).toMatchObject({ endpoint: f.inference.url, headerNames: ['Authorization'] });
  expect(JSON.stringify(await f.services.pi.inference.nativeDetails())).not.toContain('PRIVATE_HEADER');
});

test('ChatGPT test uses the saved Codex credentials and Responses protocol', async () => {
  const f = fixture();

  await f.inferenceStore.put({ ...f.inference, url: CHATGPT_INFERENCE_URL, headers: [], chatgpt: { access: 'CHATGPT_PRIVATE', refresh: 'REFRESH_PRIVATE', accountId: 'account', expires: Date.now() + 600000 } });
  f.inferenceFetch.mockImplementation(async () => new Response('data: {"type":"response.output_text.delta","delta":"OK"}\n\n', { headers: { 'content-type': 'text/event-stream' } }));
  const record = (await f.services.pi.inference.handle({ operation: 'list' }) as any[])[0];
  const checks = await testMobileConnection(f.services, { kind: 'inference', connection: record }, grant);

  expect(checks.every(item => item.status === 'PASS')).toBe(true);
  expect(String(f.inferenceFetch.mock.calls[0][0])).toBe(CHATGPT_INFERENCE_URL);
  expect(JSON.parse(String(f.inferenceFetch.mock.calls[0][1]?.body))).toMatchObject({ input: expect.any(Array), stream: true, store: false });
  expect(JSON.stringify(checks)).not.toMatch(/CHATGPT_PRIVATE|REFRESH_PRIVATE/);
});

test.each([401, 429])('inference HTTP %s is not mistaken for a successful connection', async status => {
  const f = fixture();

  f.inferenceFetch.mockImplementation(async () => new Response('PRIVATE_HEADER', { status }));
  const checks = await testMobileConnection(f.services, { kind: 'inference', connection: f.inference }, grant);

  expect(checks.at(-1)).toMatchObject({ status: 'FAIL', detail: expect.stringContaining(`HTTP ${status}`) });
  expect(JSON.stringify(checks)).not.toContain('PRIVATE_HEADER');
});

test('an HTTP 200 streaming error does not pass the inference test', async () => {
  const f = fixture();

  f.inferenceFetch.mockImplementation(async () => new Response('data: {"error":{"message":"PRIVATE_HEADER"}}\n\n'));
  const checks = await testMobileConnection(f.services, { kind: 'inference', connection: f.inference }, grant);

  expect(checks.at(-1)).toMatchObject({ status: 'FAIL', detail: expect.stringContaining('streaming error') });
  expect(JSON.stringify(checks)).not.toContain('PRIVATE_HEADER');
});

test('saved VD diagnostics retain configured secret headers and check the real workspace endpoint', async () => {
  const f = fixture();
  const record = (await f.services.vd.handle({ operation: 'list' }) as any[])[0];
  const checks = await testMobileConnection(f.services, { kind: 'vd', connection: record }, grant);

  expect(checks.at(-1)).toMatchObject({ status: 'PASS', detail: expect.stringContaining('1 workspace') });
  expect(String(f.vdFetch.mock.calls[0][0])).toBe('https://vd.example/api/workspaces');
  expect(new Headers(f.vdFetch.mock.calls[0][1]?.headers).get('authorization')).toBe('VD_PRIVATE');
  expect(JSON.stringify(checks)).not.toContain('VD_PRIVATE');
});
