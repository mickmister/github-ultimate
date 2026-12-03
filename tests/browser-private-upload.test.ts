import { test, expect, vi, afterEach } from 'vitest';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { collect } from '../cli/browser/manifest';
import { publish, hash } from '../cli/browser/private-upload';

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
test('missing authorization is explicit and performs no network request', async () => {
  vi.stubEnv('PI_DIAGNOSTIC_S3_ACCESS_KEY_ID', '');
  const fetcher = vi.fn(); vi.stubGlobal('fetch', fetcher);
  expect(await publish('/unused', { run: 'test' })).toEqual({ status: 'missing-grant', receipts: [] });
  expect(fetcher).not.toHaveBeenCalled();
});
test.each([200, 412])('conditional content-addressed write and verified readback receipt (%s; adapter, not live storage)', async putStatus => {
  const root = await mkdtemp(join(tmpdir(), 'private-publication-'));
  const body = Buffer.from('private diagnostic witness');
  try {
    await writeFile(join(root, 'witness.txt'), body);
    for (const [name, value] of Object.entries({ ENDPOINT: 'https://storage.example', BUCKET: 'private', PREFIX: 'browser', REGION: 'us-east-1', ACCESS_KEY_ID: 'fixture', SECRET_ACCESS_KEY: 'fixture-secret' }))
      vi.stubEnv(`PI_DIAGNOSTIC_S3_${name}`, value);
    const fetcher = vi.fn(async (request: Request) => {
      if (request.method === 'PUT') { expect(request.headers.get('if-none-match')).toBe('*'); expect(Buffer.from(await request.arrayBuffer())).toEqual(body); expect(request.headers.get('authorization')).toContain('if-none-match'); return new Response('', { status: putStatus }); }
      return new Response(body, { headers: { 'x-amz-version-id': 'fixture-version' } });
    });
    vi.stubGlobal('fetch', fetcher);
    const identity = { source: 'a'.repeat(40), run: 'fixture-run', attempt: '1' };
    await writeFile(join(root, 'manifest.json'), JSON.stringify(await collect(root, identity)));
    const result = await publish(root, identity);
    expect(result.status).toBe('verified');
    expect(result.receipts[0]).toMatchObject({ sha256: hash(body), size: body.length, verified: true, run: 'fixture-run', versionId: 'fixture-version' });
    expect(fetcher).toHaveBeenCalledTimes(2);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test.each(['put-error', 'readback-mismatch', 'oversized-readback', 'changed-file', 'identity-mismatch'])('publication fails explicitly: %s', async kind => {
  const root = await mkdtemp(join(tmpdir(), 'private-publication-'));
  const identity = { source: 'a'.repeat(40), run: 'fixture-run', attempt: '1' };
  try {
    await writeFile(join(root, 'witness.txt'), 'private');
    await writeFile(join(root, 'manifest.json'), JSON.stringify(await collect(root, identity)));
    for (const [name, value] of Object.entries({ ENDPOINT: 'https://storage.example', BUCKET: 'private', PREFIX: 'browser', REGION: 'us-east-1', ACCESS_KEY_ID: 'fixture', SECRET_ACCESS_KEY: 'fixture-secret' })) vi.stubEnv(`PI_DIAGNOSTIC_S3_${name}`, value);
    if (kind === 'changed-file') await writeFile(join(root, 'witness.txt'), 'changed');
    const fetcher = vi.fn(async (request: Request) => request.method === 'PUT'
      ? new Response('', { status: kind === 'put-error' ? 403 : 412 })
      : new Response(kind === 'oversized-readback' ? 'too many private bytes' : 'invalid'));
    vi.stubGlobal('fetch', fetcher);
    await expect(publish(root, { ...identity, ...(kind === 'identity-mismatch' ? { run: 'different-command' } : {}) })).rejects.toThrow();
    if (['changed-file', 'identity-mismatch'].includes(kind)) expect(fetcher).not.toHaveBeenCalled();
  } finally { await rm(root, { recursive: true, force: true }); }
});
