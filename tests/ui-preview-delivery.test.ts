import { test, expect, vi } from 'vitest';
// @ts-expect-error project operator scripts are JavaScript
import { deployPagesBranch, pagesDeliveryMode } from '../scripts/deploy-pages-branch.mjs';
// @ts-expect-error project operator scripts are JavaScript
import { reportUiPreview } from '../scripts/report-ui-preview.mjs';

const commit = 'a'.repeat(40);
const config = { build_type: 'legacy', source: { branch: 'gh-pages', path: '/' }, html_url: 'https://example.github.io/repo/' };
function deployment(builds: object[]) {
  const api = vi.fn(async (path: string) => path === 'pages' ? config : path === 'pages/builds' ? {} : builds.shift());
  return { repository: 'owner/repo', api, remoteCommit: vi.fn(() => commit), sleep: vi.fn(), attempts: builds.length };
}

test('branch build polling ignores stale builds and waits for exact tree completion', async () => {
  const options = deployment([{ commit: 'b'.repeat(40), status: 'built' }, { commit, status: 'building' }, { commit, status: 'built' }]);
  await expect(deployPagesBranch(options)).resolves.toEqual({ pageUrl: config.html_url, commit });
  expect(options.api.mock.calls).toEqual([['pages'], ['pages/builds', 'POST'], ...Array(3).fill(['pages/builds/latest'])]);
  expect(options.sleep).toHaveBeenCalledTimes(3);
});

test('branch build failure and stale-build timeout fail closed', async () => {
  await expect(deployPagesBranch(deployment([{ commit, status: 'errored' }]))).rejects.toThrow('build failed');
  await expect(deployPagesBranch(deployment([{ commit: 'b'.repeat(40), status: 'built' }]))).rejects.toThrow('timed out');
});

test('invalid tree and preflight mismatch never request a build', async () => {
  const options = deployment([]);
  options.remoteCommit.mockReturnValue('');
  await expect(deployPagesBranch(options)).rejects.toThrow('Invalid gh-pages commit');
  expect(options.api).toHaveBeenCalledTimes(1);
  options.api.mockResolvedValue({ ...config, build_type: 'workflow' });
  await expect(deployPagesBranch(options)).rejects.toThrow('No UI deployment occurred');
  expect(options.remoteCommit).toHaveBeenCalledTimes(1);
});

const env = { PAGE_URL: config.html_url, PREVIEW_PATH: 'previews/branch-hash', GITHUB_REPOSITORY: 'owner/repo', GITHUB_SHA: commit, GITHUB_RUN_ID: '42', GITHUB_RUN_ATTEMPT: '2', GITHUB_OUTPUT: 'output', GITHUB_STEP_SUMMARY: 'summary' };
const identity = { sha: commit, kind: 'expo-ui', source: `https://github.com/owner/repo/commit/${commit}`, build: 'https://github.com/owner/repo/actions/runs/42/attempts/2', basePath: '/repo/previews/branch-hash/ui' };
const response = (data: object) => ({ ok: true, json: async () => data });

test('readback retries transient errors and stale same-SHA attempts before linking exact build', async () => {
  const fetchIdentity = vi.fn().mockRejectedValueOnce(Error('network')).mockResolvedValueOnce({ ok: false }).mockResolvedValueOnce(response({ ...identity, build: identity.build.replace('/2', '/1') })).mockResolvedValueOnce(response(identity));
  const status = vi.fn(); const append = vi.fn();
  const result = await reportUiPreview({ env, fetchIdentity, sleep: vi.fn(), attempts: 4, status, append });
  expect(result.url).toBe('https://example.github.io/repo/previews/branch-hash/ui/');
  expect(status).toHaveBeenCalledExactlyOnceWith({ url: result.url });
  expect(append.mock.calls[1][1]).toContain(`[exact build](${identity.build})`);
  expect(append.mock.calls[1][1]).toContain('moving/latest');
  expect(fetchIdentity.mock.calls[0][0]).toContain(`verify=${commit}-42-2`);
});

for (const mismatch of [{ sha: 'b'.repeat(40) }, { kind: 'hosted' }, { source: 'https://wrong/' }, { build: 'https://wrong/' }, { basePath: '/wrong' }]) {
  test(`readback rejects mismatched ${Object.keys(mismatch)[0]} without success effects`, async () => {
    const status = vi.fn(); const append = vi.fn();
    await expect(reportUiPreview({ env, fetchIdentity: vi.fn(async () => response({ ...identity, ...mismatch })), sleep: vi.fn(), attempts: 2, status, append })).rejects.toThrow('no successful preview status emitted');
    expect(status).not.toHaveBeenCalled(); expect(append).not.toHaveBeenCalled();
  });
}

test('status API failure propagates without writing a success summary', async () => {
  const append = vi.fn();
  await expect(reportUiPreview({ env, fetchIdentity: async () => response(identity), status: () => { throw Error('permission denied'); }, append })).rejects.toThrow('permission denied');
  expect(append).not.toHaveBeenCalled();
});


test('delivery detection preserves Actions and recognizes only the supported branch source', async () => {
  expect(pagesDeliveryMode({ build_type: 'workflow' })).toBe('workflow');
  expect(pagesDeliveryMode(config)).toBe('branch');
  for (const invalid of [{ ...config, source: { branch: 'main', path: '/' } }, { ...config, source: { branch: 'gh-pages', path: '/docs' } }, {}]) {
    expect(() => pagesDeliveryMode(invalid)).toThrow('Unsupported Pages source');
  }
  const options = deployment([]);
  options.api.mockResolvedValue({ build_type: 'workflow' });
  await expect(deployPagesBranch({ ...options, detect: true })).resolves.toEqual({ mode: 'workflow' });
  expect(options.api.mock.calls).toEqual([['pages']]);
  expect(options.remoteCommit).not.toHaveBeenCalled();
});
