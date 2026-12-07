import { test, expect } from 'vitest';
import { mkdtemp, writeFile, chmod, rm, readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parse } from 'yaml';

test('Pages branch preflight rejects Actions source without requesting a build', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'ui-pages-api-'));
  try {
    const gh = join(directory, 'gh');
    await writeFile(gh, `#!${process.execPath}
if (process.argv.at(-1).endsWith('/builds')) { console.error('unexpected side effect'); process.exit(2); }
console.log(JSON.stringify({build_type: process.env.MODE, source:{branch:'gh-pages',path:'/'}, html_url:'https://example.github.io/repo/'}));
`);
    await chmod(gh, 0o700);
    for (const mode of ['workflow', 'legacy']) {
      const result = spawnSync(process.execPath, ['scripts/deploy-pages-branch.mjs', '--check'], { cwd: resolve('.'), encoding: 'utf8', env: { ...process.env, PATH: `${directory}:${process.env.PATH}`, GITHUB_REPOSITORY: 'owner/repo', MODE: mode } });
      expect(result.status).toBe(mode === 'legacy' ? 0 : 1);
      expect(result.stdout + result.stderr).not.toContain('unexpected side effect');
      if (mode === 'workflow') expect(result.stderr).toContain('No UI deployment occurred');
    }
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('parsed UI/legacy jobs serialize shared publication without feature payload artifacts', async () => {
  const ui = parse(await readFile('.github/workflows/ui-preview.yml', 'utf8'));
  const ci = parse(await readFile('.github/workflows/ci.yml', 'utf8'));
  expect(ui.on.push.branches).toEqual(['**', '!gh-pages']);
  expect(ui.on).toHaveProperty('workflow_dispatch');
  expect(ui.jobs.preview.needs).toBeUndefined();
  expect(ui.jobs.preview.concurrency).toEqual(ci.jobs.pages.concurrency);
  expect(ui.jobs.preview.concurrency['cancel-in-progress']).toBe(false);
  const runs = ui.jobs.preview.steps.map((step: { run?: string }) => step.run).filter(Boolean);
  expect(runs.indexOf('node scripts/build-ui-preview.mjs')).toBeLessThan(runs.indexOf('node scripts/publish-hosted.mjs'));
  expect(runs.indexOf('node scripts/deploy-pages-branch.mjs --check')).toBeLessThan(runs.indexOf('node scripts/publish-hosted.mjs'));
  expect(ui.jobs.preview.steps.some((step: { uses?: string }) => /artifact/.test(step.uses || ''))).toBe(false);
  expect(ci.jobs.verify.needs).toEqual(['build', 'browser']);
});


test('legacy publication retains its Actions deployer without imposing the UI migration', async () => {
  const ci = parse(await readFile('.github/workflows/ci.yml', 'utf8'));
  const steps = ci.jobs.pages.steps;
  const detect = steps.find((step: { id?: string }) => step.id === 'pages-mode');
  expect(detect.run).toBe('node scripts/deploy-pages-branch.mjs --detect');
  expect(steps.indexOf(detect)).toBeLessThan(steps.findIndex((step: { id?: string }) => step.id === 'publish'));
  expect(steps.some((step: { run?: string }) => step.run === 'node scripts/deploy-pages-branch.mjs --check')).toBe(false);
  const artifact = steps.find((step: { id?: string }) => step.id === 'pages-artifact');
  expect(artifact.uses).toBe('actions/upload-pages-artifact@56afc609e74202658d3ffba0e8f6dda462b719fa');
  expect(artifact.if).toBe("steps.publish.outputs.skipped != 'true' && steps.pages-mode.outputs.mode == 'workflow'");
  expect(artifact.with.path).toBe('pages-site');
  const deploy = steps.find((step: { id?: string }) => step.id === 'deploy');
  expect(deploy.env.PAGES_ARTIFACT_ID).toBe('${{ steps.pages-artifact.outputs.artifact_id }}');
  expect(deploy.run).toContain('node --experimental-strip-types cli/deploy-pages.ts');
  expect(deploy.run).toContain('node scripts/deploy-pages-branch.mjs');
  expect(deploy.run).toContain('exit 1');
});


test('UI prerequisite fails before dependency setup and reports blocked delivery without preview links', async () => {
  const workflow = parse(await readFile('.github/workflows/ui-preview.yml', 'utf8'));
  const steps = workflow.jobs.preview.steps;
  const preflight = steps.find((step: { id?: string }) => step.id === 'preflight');
  expect(preflight.run).toBe('node scripts/deploy-pages-branch.mjs --check');
  expect(steps.indexOf(preflight)).toBeLessThan(steps.findIndex((step: { run?: string }) => step.run === 'pnpm --dir ui install --frozen-lockfile'));
  const blocked = steps.find((step: { name?: string }) => step.name === 'Explain blocked preview delivery');
  expect(blocked.if).toBe("failure() && steps.preflight.outcome == 'failure'");
  expect(blocked.env.SOURCE_URL).toContain('/commit/${{ github.sha }}');
  expect(blocked.env.BUILD_URL).toContain('/attempts/${{ github.run_attempt }}');
  expect(blocked.run).toContain('NOT deployed');
  expect(blocked.run).toContain('No shared gh-pages write');
  expect(blocked.run).not.toContain('previews/');
  expect(blocked.run).toContain('GITHUB_STEP_SUMMARY');
});
