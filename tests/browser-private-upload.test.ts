import { test, expect, vi, afterEach } from 'vitest';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { publish, hash } from '../cli/browser/private-upload';

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
test('missing authorization is explicit and performs no network request', async () => {
  vi.stubEnv('PI_DIAGNOSTIC_S3_ACCESS_KEY_ID', '');
  const fetcher = vi.fn(); vi.stubGlobal('fetch', fetcher);
  expect(await publish('/unused', { run: 'test' })).toEqual({ status: 'missing-grant', receipts: [] });
  expect(fetcher).not.toHaveBeenCalled();
});
test('conditional content-addressed write and verified readback receipt (deterministic adapter, not live storage)', async () => {
  const root = await mkdtemp(join(tmpdir(), 'private-publication-'));
  const body = Buffer.from('private diagnostic witness');
  try {
    await writeFile(join(root, 'witness.txt'), body);
    for (const [name, value] of Object.entries({ ENDPOINT: 'https://storage.example', BUCKET: 'private', PREFIX: 'browser', REGION: 'us-east-1', ACCESS_KEY_ID: 'fixture', SECRET_ACCESS_KEY: 'fixture-secret' }))
      vi.stubEnv(`PI_DIAGNOSTIC_S3_${name}`, value);
    const fetcher = vi.fn(async (request: Request) => {
      if (request.method === 'PUT') { expect(request.headers.get('if-none-match')).toBe('*'); expect(Buffer.from(await request.arrayBuffer())).toEqual(body); return new Response('', { status: 200 }); }
      return new Response(body, { headers: { 'x-amz-version-id': 'fixture-version' } });
    });
    vi.stubGlobal('fetch', fetcher);
    const result = await publish(root, { source: 'fixture-source', run: 'fixture-run', attempt: '1' });
    expect(result.status).toBe('verified');
    expect(result.receipts[0]).toMatchObject({ sha256: hash(body), size: body.length, verified: true, run: 'fixture-run', versionId: 'fixture-version' });
    expect(fetcher).toHaveBeenCalledTimes(2);
  } finally { await rm(root, { recursive: true, force: true }); }
});
