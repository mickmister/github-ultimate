import { expect, it } from 'vitest';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { publish, configuredUpload, type Upload } from '../scripts/screenshot-summary/publish';
import { screenshotRecordKey, screenshotScope, screenshotURL, verifyScreenshotBytes } from '../src/screenshot-summary';
import { inheritRepositoryPreviews, resolvePreviewSlots, screenshotRepository } from '../hosted/preview-slots';
import type { WorkspaceManifest } from '../hosted/manifest';
const source = 'a'.repeat(40), repository = 'mickmister/github-ultimate', branch = 'feature/a';
const identity = { source, repository, branch, storybook: 'root', runId: '1234', runNumber: 50, attempt: 1, sourceTime: '2026-01-01T00:00:00.000Z' };
const gallery = 'https://mickmister.github.io/github-ultimate/previews/b-main-0d6e4079e36703eb/pi-web/screenshots/';
const digest = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
async function fixture(status = 'complete') {
  const dir = await mkdtemp(join(process.env.HOME!, 'summary-test-'));
  const bytes = Buffer.from('89504e470d0a1a0a00000000', 'hex'), file = `story-${'b'.repeat(64)}.png`;
  const capture = { story: { id: 'story--one', title: 'Story', name: 'One' }, size: 'phone', width: 390, height: 844, orientation: 'portrait', theme: 'light', status: 'success', file, bytes: bytes.length, sha256: digest(bytes) };
  const captures = status === 'failed' ? [] : status === 'partial' ? [capture, { ...capture, status: 'failed', file: undefined, error: '<failed>' }] : [capture];
  await writeFile(join(dir, file), bytes);
  await writeFile(join(dir, 'manifest.json'), JSON.stringify({ status, metadata: { sourceRevision: source, generatedAt: identity.sourceTime }, captures }));
  await writeFile(join(dir, 'catalog.md'), '# Local');
  return { dir, file, bytes };
}
function storage(fail?: string) {
  const objects = new Map<string, Uint8Array>();
  const upload: Upload = async (key, bytes) => {
    if (key.endsWith(fail ?? '\0')) throw Error('injected failed transfer');
    if (objects.has(key)) throw Error('overwrite');
    objects.set(key, bytes);
    return { key, bytes: bytes.length, sha256: digest(bytes), versionId: 'private-version' };
  };
  return { objects, upload };
}
it('same-SHA reruns have distinct immutable links, story/capture identities and no mutable latest race', async () => {
  const a = await fixture(), b = await fixture(); const store = storage();
  try {
    const newer = await publish(b.dir, { ...identity, runNumber: 51 }, gallery, 'approved/', store.upload);
    const older = await publish(a.dir, identity, gallery, 'approved/', store.upload);
    expect(newer.publication).not.toBe(older.publication);
    expect(newer.batchURL).not.toBe(older.batchURL);
    const records = [...store.objects.keys()].filter(k => k.includes('/records/')).sort();
    expect(records[0]).toBe('approved/' + screenshotRecordKey(newer));
    expect(new URL(older.captures[0].url).searchParams.get('source')).toBe(source);
    expect(new URL(older.captures[0].url).searchParams.get('publication')).toBe(older.publication);
    expect(new URL(older.captures[0].url).searchParams.get('runNumber')).toBe('50');
    expect(store.objects.has('approved/' + screenshotRecordKey(older))).toBe(true);
    expect(older.captures[0].manager).toContain('/root-storybook/');
    expect(new TextDecoder().decode(store.objects.get(older.markdown.key))).toContain(older.captures[0].storyURL);
    await verifyScreenshotBytes(a.bytes, older.captures[0].image!);
  } finally { await rm(a.dir, { recursive: true }); await rm(b.dir, { recursive: true }); }
});
it.each(['partial', 'failed'])('publishes honest %s reports after required verification', async status => {
  const f = await fixture(status), s = storage();
  try { const result = await publish(f.dir, identity, gallery, '', s.upload); expect(result.status).toBe(status); expect([...s.objects.keys()].at(-1)).toBe(screenshotRecordKey(result)); } finally { await rm(f.dir, { recursive: true }); }
});
it.each(['catalog.md', 'receipts.json', '.png'])('failed %s never creates a discoverable record', async failure => {
  const f = await fixture(), s = storage();
  try {
    const upload: Upload = (key, bytes, type) => key.endsWith(failure) ? Promise.reject(Error('injected')) : s.upload(key, bytes, type);
    await expect(publish(f.dir, identity, gallery, '', upload)).rejects.toThrow();
    expect([...s.objects.keys()].some(k => k.includes('/records/'))).toBe(false);
  } finally { await rm(f.dir, { recursive: true }); }
});
it('rejects local corruption and wrong receipts', async () => {
  const f = await fixture();
  try {
    await writeFile(join(f.dir, f.file), Buffer.from('broken'));
    await expect(publish(f.dir, identity, gallery, '', storage().upload)).rejects.toThrow('Local PNG');
    await expect(verifyScreenshotBytes(f.bytes, { key: 'x', sha256: '0'.repeat(64), bytes: f.bytes.length })).rejects.toThrow('digest');
  } finally { await rm(f.dir, { recursive: true }); }
});
it('orders attempts before lower reruns and isolates branch exact hashes', () => {
  const a = { ...identity, publication: crypto.randomUUID(), storybook: 'root' as const };
  expect(screenshotRecordKey({ ...a, attempt: 2 }) < screenshotRecordKey(a)).toBe(true);
  expect(screenshotScope(repository, 'a/b', 'root')).not.toBe(screenshotScope(repository, 'a-b', 'root'));
  expect(screenshotURL(gallery, { repository, branch, source, storybook: a.storybook, publication: a.publication })).toContain(source);
});
it('inherits fresh-workspace previews with remote identity and honors explicit disabled/override slots', () => {
  const manifest: WorkspaceManifest = { schema_version: 1, workspace: 'first', observed_at: identity.sourceTime, repositories: [{ path: '.', branch: `refs/heads/${branch}`, remotes: [{ name: 'origin', url: `https://github.com/${repository}.git` }], publication: 'unverified' }] };
  const empty = { schema_version: 1 as const, repositories: [] };
  const config = inheritRepositoryPreviews(empty, manifest, 'owner/nugs');
  const first = resolvePreviewSlots(config, manifest)[0];
  const second = resolvePreviewSlots(inheritRepositoryPreviews(empty, { ...manifest, workspace: 'second' }, 'owner/nugs'), { ...manifest, workspace: 'second' })[0];
  expect(first.url).not.toBe(second.url); expect(first.url).toContain('owner%2Fnugs');
  expect(screenshotRepository(manifest)?.branch).toBe(branch);
  const disabled = { ...config, repositories: config.repositories.map(r => ({ ...r, previewSlots: r.previewSlots.map(s => ({ ...s, enabled: false })) })) };
  expect(resolvePreviewSlots(inheritRepositoryPreviews(disabled, manifest, 'owner/nugs'), manifest)).toEqual([]);
  expect(screenshotRepository({ ...manifest, repositories: [...manifest.repositories!, ...manifest.repositories!] })).toBeUndefined();
});
it('missing destination fails closed, without inventing a bucket', () => { expect(() => configuredUpload({})).toThrow('S3_CACHE_URL'); });
it.each(['b2', 'standard'])('uses provider-aware %s signing, exact version readback and rejects digest/size/failure responses', async provider => {
  const endpoint = provider === 'b2' ? 'https://s3.us-west-004.backblazeb2.com' : 'https://s3.example.test';
  const env = { S3_CACHE_URL: endpoint, S3_CACHE_REGION: 'us-west-004', S3_CACHE_BUCKET: 'private-bucket', S3_CACHE_PREFIX: 'approved', S3_CACHE_ACCESS_KEY_ID: 'fixture-key', S3_CACHE_SECRET_ACCESS_KEY: 'fixture-secret' };
  const bytes = new Uint8Array([1, 2, 3]);
  let mode = 'ok'; const requests: Request[] = [];
  const fetcher: typeof fetch = async input => {
    const request = input as Request; requests.push(request);
    if (request.method === 'PUT') return new Response(null, { status: mode === 'denied' ? 403 : 200, headers: mode === 'no-version' ? {} : { 'x-amz-version-id': 'v1' } });
    return new Response(mode === 'digest' ? new Uint8Array([3, 2, 1]) : mode === 'size' ? new Uint8Array([1, 2, 3, 4]) : bytes, { headers: { 'x-amz-version-id': mode === 'wrong-version' ? 'v2' : 'v1' } });
  };
  const { upload } = configuredUpload(env, fetcher);
  const result = await upload('approved/unique/one', bytes, 'image/png');
  expect(result.versionId).toBe('v1');
  expect(requests[0].headers.get('if-none-match')).toBe(provider === 'b2' ? null : '*');
  expect(requests[0].headers.get('authorization')).toContain('AWS4-HMAC-SHA256');
  expect(new URL(requests[1].url).searchParams.get('versionId')).toBe('v1');
  for (const failure of ['digest', 'size', 'denied', ...(provider === 'b2' ? ['no-version', 'wrong-version'] : [])]) {
    mode = failure; await expect(upload('approved/unique/' + failure, bytes, 'image/png')).rejects.toThrow();
  }
  await expect(upload('other/key', bytes, 'image/png')).rejects.toThrow('bounded');
});
