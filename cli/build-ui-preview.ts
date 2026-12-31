import { execFileSync } from 'node:child_process';
import { appendFile, writeFile } from 'node:fs/promises';
import { validateStaticExport } from './ui-static-export.ts';
// @ts-expect-error Dependency-free publisher.
import { previewDirectory } from '../scripts/publish-hosted.mjs';

const branch = process.env.GITHUB_REF_NAME || execFileSync('git', ['branch', '--show-current'], { encoding: 'utf8' }).trim();
const sha = process.env.GITHUB_SHA || execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
const repository = process.env.GITHUB_REPOSITORY || 'mickmister/github-ultimate';

if (!/^[\w-]+\/[\w-]+$/.test(repository) || !/^[a-f0-9]{40}$/.test(sha) || !branch || branch === 'gh-pages') throw Error('Invalid preview source');

if (execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim() !== sha) throw Error('Checkout does not match source SHA');

const basePath = `/${repository.split('/')[1]}/previews/${previewDirectory(branch)}/ui`;

if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, `base_path=${basePath}\n`);

// Keep UI-owned dependencies out of root compilation; pnpm run may auto-sync an install.
execFileSync(process.execPath, ['--experimental-strip-types', 'scripts/export-web.mts'], {
  cwd: 'ui', stdio: 'inherit', env: { ...process.env, EXPO_BASE_URL: basePath },
});
// @ts-expect-error Root-owned runtime bundler keeps Expo's workspace independent.
const { buildUiRuntime } = await import('../scripts/build-ui-runtime.mjs');

await buildUiRuntime('ui/dist', sha);
await validateStaticExport('ui/dist', basePath);
await writeFile('ui/dist/build.json', JSON.stringify({ kind: 'expo-ui', repository, branch, sha, basePath, source: `https://github.com/${repository}/commit/${sha}`, build: process.env.GITHUB_RUN_ID ? `https://github.com/${repository}/actions/runs/${process.env.GITHUB_RUN_ID}/attempts/${process.env.GITHUB_RUN_ATTEMPT}` : null }, null, 2) + '\n');
