import { test, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, readFile, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import { staticPreview, previewPrefix } from '../ui/scripts/static-preview.mts';
import { deployPages } from '../cli/deploy-pages.ts';
import { validateStaticExport } from '../cli/ui-static-export.ts';
import { verifyUiIdentity } from '../cli/report-ui-preview.ts';
// @ts-expect-error Dependency-free publisher.
import { publishHosted, previewDirectory } from '../scripts/publish-hosted.mjs';

test('workflow-mode deployment refuses a missing uploader artifact ID before any API call', async () => {
  let calls = 0;

  await expect(deployPages({ GITHUB_REPOSITORY: 'owner/repo', GITHUB_SHA: 'a'.repeat(40) }, async () => {
    calls++;

    throw Error('unexpected request');
  })).rejects.toThrow('Missing repository-scoped');
  expect(calls).toBe(0);
});

test('directory-content artifact extraction restores actual publisher consumer layouts', async () => {
  const ci = parse(await readFile('.github/workflows/ci.yml', 'utf8'));
  const root = await mkdtemp(join(tmpdir(), 'artifact-layout-'));

  try {
    // Local ZIP fixture models upload-artifact's directory-content root and
    // download-artifact's extraction destination; not an artifact-service test.
    for (const download of ci.jobs.pages.steps.filter((s: any) => s.uses?.startsWith('actions/download-artifact@'))) {
      const upload = [...ci.jobs.build.steps, ...ci.jobs['ui-preview'].steps].find((s: any) => s.with?.name === download.with.name);
      const source = join(root, 'producer', upload.with.path);
      const destination = join(root, 'consumer', download.with.path);

      await mkdir(join(source, 'nested'), { recursive: true });
      await mkdir(destination, { recursive: true });
      await writeFile(join(source, 'index.html'), download.with.name);
      await writeFile(join(source, 'nested/asset.js'), 'asset');
      const archive = join(root, 'payload.zip');

      execFileSync('zip', ['-qr', archive, '.'], { cwd: source });
      execFileSync('unzip', ['-q', archive, '-d', destination]);
      expect(await readFile(join(destination, 'index.html'), 'utf8')).toBe(download.with.name);
      expect(await readFile(join(destination, 'nested/asset.js'), 'utf8')).toBe('asset');
      expect((await readdir(destination)).sort()).toEqual(['index.html', 'nested']);
      await rm(archive);
    }
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('CDN readback rejects a same-SHA older run attempt', async () => {
  const env = { GITHUB_REPOSITORY: 'owner/repo', GITHUB_REF_NAME: 'feature/a', GITHUB_SHA: 'a'.repeat(40), GITHUB_RUN_ID: '10', GITHUB_RUN_ATTEMPT: '2' };
  const url = 'https://example.test/repo/previews/slot/ui/';
  const identity = { kind: 'expo-ui', repository: env.GITHUB_REPOSITORY, branch: env.GITHUB_REF_NAME, sha: env.GITHUB_SHA, source: `https://github.com/owner/repo/commit/${env.GITHUB_SHA}`, build: 'https://github.com/owner/repo/actions/runs/10/attempts/1', basePath: '/repo/previews/slot/ui' };
  const fetcher = async () => Response.json(identity);

  await expect(verifyUiIdentity(url, env, fetcher, 1, async () => {})).rejects.toThrow('identity mismatch');
  identity.build = 'https://github.com/owner/repo/actions/runs/10/attempts/2';
  await expect(verifyUiIdentity(url, env, fetcher, 1, async () => {})).resolves.toBeUndefined();
});

test('UI and legacy merges preserve each other, validate identity and refuse stale/concurrent rollback', async () => {
  const root = await mkdtemp(join(tmpdir(), 'expo-publish-'));
  const repo = join(root, 'repo'), remote = join(root, 'remote.git'), source = join(root, 'hosted'), ui = join(root, 'ui'), output = join(root, 'output'), story = join(root, 'story');
  const env = { ...process.env, GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.test', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.test' };
  const git = (args: string[], cwd = repo) => execFileSync('git', args, { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

  try {
    for (const dir of [repo, source, ui, story]) await mkdir(dir);
    git(['init', '--bare', remote], root); git(['init', '-b', 'main']); git(['commit', '--allow-empty', '-m', 'source']); git(['remote', 'add', 'origin', remote]); git(['push', 'origin', 'main']);
    git(['push', 'origin', 'HEAD:refs/heads/peer']);
    const sha = git(['rev-parse', 'HEAD']), basePath = `/repo/previews/${previewDirectory('main')}/ui`;

    await writeFile(join(source, 'index.html'), 'legacy'); await writeFile(join(source, 'build.json'), JSON.stringify({ sha }));
    await writeFile(join(story, 'index.html'), 'Pi Storybook'); await writeFile(join(story, 'build.json'), JSON.stringify({ kind: 'pi-web-storybook', sha, storiesOnly: true }));
    await mkdir(join(ui, 'nested')); await writeFile(join(ui, 'nested/index.html'), `<script src="${basePath}/asset.js"></script>`); await writeFile(join(ui, 'asset.js'), 'export default 1'); await writeFile(join(ui, 'index.html'), 'Expo');
    const metadata = { kind: 'expo-ui', repository: 'owner/repo', branch: 'main', sha, basePath };

    await writeFile(join(ui, 'build.json'), JSON.stringify(metadata));
    const options = { remote, source, output, branch: 'main', sha, repository: 'owner/repo' };

    await publishHosted({ ...options, branch: 'peer', piWebStorybook: story });
    const before = git(['rev-parse', 'refs/heads/gh-pages'], remote);

    await mkdir(join(source, 'storybook')); await writeFile(join(source, 'storybook/index.html'), 'Hosted Storybook');
    await publishHosted({ ...options, ui, piWebStorybook: story });
    expect(git(['rev-parse', 'refs/heads/gh-pages^'], remote)).toBe(before);
    const manifest = JSON.parse(await readFile(join(output, 'previews.json'), 'utf8'));

    expect(manifest.main).toMatchObject({ sha, uiSha: sha });
    expect(manifest.peer.sha).toBe(sha);
    expect(await readFile(join(output, 'previews', previewDirectory('peer'), 'index.html'), 'utf8')).toBe('legacy');
    const slot = join(output, 'previews', previewDirectory('main'));

    expect(await readFile(join(slot, 'index.html'), 'utf8')).toBe('legacy');
    expect(await readFile(join(slot, 'storybook/index.html'), 'utf8')).toBe('Hosted Storybook');
    await expect(publishHosted({ ...options, ui, piWebStorybook: story, expectedBuild: 'https://github.com/owner/repo/actions/runs/1/attempts/2' })).rejects.toThrow('attempt identity mismatch');
    await writeFile(join(source, 'build.json'), JSON.stringify({ sha: '0'.repeat(40) }));
    await expect(publishHosted({ ...options, ui, piWebStorybook: story })).rejects.toThrow('source SHA');
    await writeFile(join(source, 'build.json'), JSON.stringify({ sha }));
    expect(await readFile(join(slot, 'ui/nested/index.html'), 'utf8')).toContain(basePath);
    expect(await readFile(join(output, 'pi-web-storybooks', previewDirectory('main'), 'index.html'), 'utf8')).toBe('Pi Storybook');
    await writeFile(join(ui, 'build.json'), JSON.stringify({ ...metadata, branch: 'wrong' }));
    await expect(publishHosted({ ...options, ui })).rejects.toThrow('identity mismatch');
    await writeFile(join(ui, 'build.json'), JSON.stringify(metadata));
    await writeFile(join(ui, 'index.html'), 'new Expo');
    const results = await Promise.allSettled([publishHosted({ ...options, ui }), publishHosted({ ...options, branch: 'peer', output: join(root, 'peer-output') })]);

    expect(results.some(result => result.status === 'fulfilled')).toBe(true);
    for (const result of results) if (result.status === 'rejected') expect(String(result.reason)).toContain('ambiguous');
    // Reconciliation from the current remote tree is safe; never force a loser.
    await publishHosted({ ...options, ui }); await publishHosted({ ...options, branch: 'peer' });
    expect(await readFile(join(slot, 'ui/index.html'), 'utf8')).toBe('new Expo');
    const prior = git(['ls-remote', 'origin', 'refs/heads/gh-pages']);

    git(['commit', '--allow-empty', '-m', 'advance']); git(['push', 'origin', 'main']);
    expect((await publishHosted({ ...options, ui })).skipped).toBe(true);
    expect(git(['ls-remote', 'origin', 'refs/heads/gh-pages'])).toBe(prior);
    const next = git(['rev-parse', 'HEAD']);

    await writeFile(join(source, 'index.html'), 'next hosted');
    await writeFile(join(source, 'build.json'), JSON.stringify({ sha: next }));
    await writeFile(join(ui, 'build.json'), JSON.stringify({ ...metadata, sha: next }));
    await writeFile(join(story, 'build.json'), JSON.stringify({ kind: 'pi-web-storybook', sha: next, storiesOnly: true }));
    const previousCommit = git(['rev-parse', 'refs/heads/gh-pages'], remote);

    await publishHosted({ ...options, sha: next, ui, piWebStorybook: story });
    expect(git(['rev-parse', 'refs/heads/gh-pages^'], remote)).toBe(previousCommit);
    expect(JSON.parse(await readFile(join(output, 'previews.json'), 'utf8')).main).toMatchObject({ sha: next, uiSha: next });
    expect(await readFile(join(slot, 'index.html'), 'utf8')).toBe('next hosted');
    expect(await readFile(join(slot, 'ui/index.html'), 'utf8')).toBe('new Expo');
    expect(await readFile(join(slot, 'storybook/index.html'), 'utf8')).toBe('Hosted Storybook');
    expect(JSON.parse(await readFile(join(output, 'pi-web-storybooks', previewDirectory('main'), 'build.json'), 'utf8')).sha).toBe(next);
    expect(JSON.parse(await readFile(join(output, 'previews.json'), 'utf8')).peer.sha).toBe(sha);
  } finally { await rm(root, { recursive: true, force: true }); }
}, 30000);

test('static export resolves nested route resources and refuses root-relative or absent assets', async () => {
  const root = await mkdtemp(join(tmpdir(), 'expo-static-'));

  try {
    await mkdir(join(root, 'nested'));
    await writeFile(join(root, 'index.html'), '<script src="/repo/slot/ui/asset.js"></script>');
    await writeFile(join(root, 'nested/index.html'), '<script src="../asset.js"></script>');
    await writeFile(join(root, 'asset.js'), '1');
    expect(await validateStaticExport(root, '/repo/slot/ui')).toBe(2);
    await writeFile(join(root, 'nested/index.html'), '<script src="/asset.js"></script>');
    await expect(validateStaticExport(root, '/repo/slot/ui')).rejects.toThrow('escapes');
    await writeFile(join(root, 'nested/index.html'), '<script src="missing.js"></script>');
    await expect(validateStaticExport(root, '/repo/slot/ui')).rejects.toThrow();
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('prefix server serves exact emitted files, rejects root fallback and retains root smoke support', async () => {
  const root = await mkdtemp(join(tmpdir(), 'prefix-http-'));
  const prefix = '/repo/previews/b-main-0123456789abcdef/ui';

  expect(() => previewPrefix('/wrong')).toThrow();
  expect(() => previewPrefix(prefix + '/')).toThrow();
  await writeFile(join(root, 'index.html'), 'index');
  await mkdir(join(root, 'settings'));
  await writeFile(join(root, 'settings/index.html'), 'settings');
  await writeFile(join(root, 'asset.ttf'), 'font');

  try {
    for (const base of [prefix, '']) {
      const server = staticPreview(root, base);

      await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));

      try {
        const address = server.address() as { port: number };
        const origin = `http://127.0.0.1:${address.port}`;

        expect(await (await fetch(origin + base + '/')).text()).toBe('index');
        expect(await (await fetch(origin + base + '/settings')).text()).toBe('settings');
        expect(await (await fetch(origin + base + '/asset.ttf')).text()).toBe('font');
        expect((await fetch(origin + base + '/missing')).status).toBe(404);

        if (base) for (const wrong of ['/', '/settings', '/asset.ttf', base + '-wrong/settings']) expect((await fetch(origin + wrong)).status).toBe(404);
      } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
    }
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('all workflows exclude firewall/OTel artifact uploads without banning browser diagnostics', async () => {
  const disabled = (condition: unknown) => condition === false || condition === '${{ false }}';
  const allowedProducts = new Set(['${{ runner.temp }}/browser-assets.tar', 'hosted-dist/', 'pi-web/client/storybook-static/', 'release/*', 'dist-safari/', 'test-results/', 'ui/dist/', 'pages-site']);
  let browserEvidence = false;

  for (const file of await readdir('.github/workflows')) {
    if (!/\.ya?ml$/.test(file)) continue;

    const workflow = parse(await readFile(`.github/workflows/${file}`, 'utf8'));

    for (const job of Object.values(workflow.jobs) as any[]) {
      if (disabled(job.if)) continue;

      for (const step of job.steps || []) {
        if (disabled(step.if)) continue;

        // The current shared observability pin transitively uploads Thoth
        // signals/traceparent, even without a visible upload-artifact step.
        expect(step.uses || '').not.toMatch(/\/observability@|Thoth\/actions\/instrument/);

        if (!step.uses?.match(/^actions\/upload-(?:pages-)?artifact@/)) continue;

        for (const path of String(step.with.path).trim().split(/\n/).map((p: string) => p.trim())) {
          expect(path).not.toMatch(/cargowall|firewall|network-audit|opentelemetry|otel|traceparent|tracestate|trace-context/i);
          expect(allowedProducts.has(path), `${file}: unreviewed artifact path ${path}`).toBe(true);

          if (path === 'test-results/') browserEvidence = true;
        }
      }
    }
  }

  expect(browserEvidence).toBe(true); // Playwright debug traces are ordinary test evidence.
  const smoke = parse(await readFile('.github/workflows/observability-smoke.yml', 'utf8'));

  expect(disabled(smoke.jobs.smoke.if)).toBe(true);
  expect(smoke.jobs.smoke.strategy.matrix.profile).toEqual(['light', 'full']);
  expect(smoke.jobs.smoke.steps.some((s: any) => s.run?.includes('test -s /tmp/cargowall.log'))).toBe(true);
  expect(smoke.jobs.smoke.steps.some((s: any) => s.uses?.startsWith('actions/upload-artifact@'))).toBe(false);
});

test('artifact orchestration preserves producer gates, exact deployment binding and capture exclusion', async () => {
  const ci = parse(await readFile('.github/workflows/ci.yml', 'utf8'));
  const publishers: string[] = [];

  for (const file of await readdir('.github/workflows')) {
    if (!/\.ya?ml$/.test(file)) continue;

    const workflow = parse(await readFile(`.github/workflows/${file}`, 'utf8'));

    for (const [name, job] of Object.entries(workflow.jobs) as [string, any][]) {
      if (job.steps?.some((s: any) => s.run?.includes('node scripts/publish-hosted.mjs'))) publishers.push(`${file}:${name}`);
    }
  }

  expect(publishers).toEqual(['ci.yml:pages']);
  expect(ci.env).toBeUndefined();
  const uploads = new Map<string, any>();
  const downloads: any[] = [];
  const paths = ['${{ runner.temp }}/browser-assets.tar', 'hosted-dist/', 'pi-web/client/storybook-static/', 'release/*', 'dist-safari/', 'test-results/', 'ui/dist/', 'pages-site'];

  for (const job of Object.values(ci.jobs) as any[]) for (const step of job.steps || []) {
    expect(step.uses || '').not.toMatch(/private-files|observability|create-github-app-token/);

    if (step.uses?.startsWith('actions/upload-')) {
      // Exact allowlist: no capture directories, trace context or broad workspace uploads.
      expect(paths).toContain(step.with.path);
      expect(step.with.name).toContain('${{ github.run_attempt }}');
      expect(step.with['include-hidden-files']).not.toBe(true);
      uploads.set(step.with.name, step);
    }

    if (step.uses?.startsWith('actions/download-artifact@')) downloads.push(step);
  }

  expect(downloads).toHaveLength(6);
  const destinations: Record<string, string> = {
    'browser-assets': '${{ runner.temp }}', 'chrome-extension': 'release',
    'hosted-page': 'hosted-dist', 'pi-web-storybook': 'pi-web/client/storybook-static', 'expo-ui': 'ui/dist',
  };

  for (const step of downloads) {
    expect(uploads.has(step.with.name)).toBe(true);
    expect(step.with.name).toContain('${{ github.sha }}-${{ github.run_attempt }}');
    expect(Object.keys(step.with).sort()).toEqual(['name', 'path']); // default current-run lookup, no pattern/fallback
    const product = step.with.name.split('-${{')[0];

    expect(step.with.path).toBe(destinations[product]);
    const render = (attempt: number) => step.with.name.replace('${{ github.sha }}', 'a'.repeat(40)).replace('${{ github.run_attempt }}', String(attempt));

    expect(render(2)).not.toBe(render(1));
  }

  expect(ci.jobs.browser.steps.some((s: any) => s.run === 'tar -xf "$RUNNER_TEMP/browser-assets.tar"')).toBe(true);
  expect(ci.jobs.verify.needs).toEqual(['build', 'browser']);
  expect(ci.jobs.release.needs).toBe('verify'); expect(ci.jobs.prerelease.needs).toBe('verify');
  expect(ci.jobs.pages.concurrency['cancel-in-progress']).toBe(false);
  expect(ci.jobs.pages.needs).toEqual(['verify', 'ui-preview']);
  // Evaluate the actual job condition over producer results and event semantics.
  const condition = ci.jobs.pages.if.replace(/always\(\)/g, 'true').replace(/startsWith\(([^,]+), ([^)]+)\)/g, '$1.startsWith($2)').replace(/needs\.ui-preview/g, 'needs.ui');
  const allows = new Function('github', 'needs', `return (${condition});`);
  const github = { repository: 'mickmister/github-ultimate', event_name: 'push', ref: 'refs/heads/main', ref_name: 'main', event: {} };

  for (const ui of ['failure', 'cancelled', 'skipped']) expect(allows(github, { verify: { result: 'success' }, ui: { result: ui } })).toBe(false);
  expect(allows(github, { verify: { result: 'failure' }, ui: { result: 'success' } })).toBe(false);
  expect(allows(github, { verify: { result: 'success' }, ui: { result: 'success' } })).toBe(true);
  expect(allows({ ...github, ref: 'refs/tags/v1' }, { verify: { result: 'success' }, ui: { result: 'skipped' } })).toBe(false);
  expect(allows({ ...github, event_name: 'delete', event: { ref_type: 'branch', ref: 'old' } }, {})).toBe(true);
  const previewSteps = ci.jobs['ui-preview'].steps as any[];
  const gate = previewSteps.findIndex(s => s.run?.includes('scripts/browser-smoke.mjs'));

  expect(gate).toBeGreaterThan(previewSteps.findIndex(s => s.id === 'export'));
  const handoff = previewSteps.findIndex(s => s.with?.name === 'expo-ui-${{ github.sha }}-${{ github.run_attempt }}');

  expect(gate).toBeLessThan(handoff);
  expect(previewSteps[handoff].with.path).toBe('ui/dist/');
  expect(previewSteps[handoff].if).toBeUndefined();
  const download = ci.jobs.pages.steps.find((s: any) => s.with?.name === 'expo-ui-${{ github.sha }}-${{ github.run_attempt }}');

  expect(download.with.path).toBe('ui/dist');
  expect(download.if).toBe("github.event_name != 'delete'");
  expect(ci.jobs['ui-preview'].concurrency).toBeUndefined();
  expect(previewSteps[gate].env.EXPO_BASE_URL).toBe('${{ steps.export.outputs.base_path }}');
  expect(previewSteps[gate].env.GITHUB_SHA).toBe('${{ github.sha }}');
  expect(previewSteps.some(s => s.run?.includes('install --with-deps chromium'))).toBe(true);

  for (const job of [ci.jobs.pages]) {
    const steps = job.steps as any[];
    const publish = steps.findIndex(s => s.id === 'publish');
    const upload = steps.findIndex(s => s.id === 'pages-artifact');
    const deploy = steps.findIndex(s => s.id === 'deploy');
    const report = steps.findIndex(s => s.run?.endsWith('cli/report-ui-preview.ts'));

    expect(publish).toBeLessThan(upload); expect(upload).toBeLessThan(deploy); expect(deploy).toBeLessThan(report);
    expect(steps[upload].uses).toBe('actions/upload-pages-artifact@56afc609e74202658d3ffba0e8f6dda462b719fa');
    expect(steps[upload].with.path).toBe('pages-site');
    expect(steps[upload].if).toBe("steps.publish.outputs.skipped != 'true'");
    expect(steps[deploy].if).toBe(steps[upload].if);
    expect(steps[deploy].env).toEqual({ GITHUB_TOKEN: '${{ github.token }}', PAGES_ARTIFACT_ID: '${{ steps.pages-artifact.outputs.artifact_id }}' });
    expect(steps[deploy].run).toBe('node --experimental-strip-types cli/deploy-pages.ts');
    expect(steps[publish].env.GITHUB_TOKEN).toBe('${{ github.token }}');
    expect(ci.jobs.pages.permissions).toMatchObject({ contents: 'write', pages: 'write', 'id-token': 'write', statuses: 'write' });
  }
});
