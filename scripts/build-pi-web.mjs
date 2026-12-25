import { execFileSync } from 'node:child_process';
import { cp, mkdir, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { payloadSize, previewDirectory } from './publish-hosted.mjs';
import { build } from 'esbuild';
import { bundleLicenses } from './bundle-licenses.mjs';
import { buildWorkflowWorker } from './build-workflow-worker.mjs';
import { compactSourceMaps } from './compact-source-maps.mjs';
import { buildSourceSearchWorker } from './build-source-search-worker.mjs';
import { portableDevframePlugin, assertPortableDevframeBundle } from './portable-devframe.mjs';
import { readInstanceBuild, emitInstanceBuild } from './instance-build.mjs';

export async function buildPiWeb(metadata, output = 'hosted-dist/pi-web') {
  const instance = await readInstanceBuild(process.env.ALOHAK_INSTANCE_CONFIG);
  const repository = process.env.GITHUB_REPOSITORY?.split('/')[1] ?? 'github-ultimate';
  const base = instance?.basePath ?? `/${repository}/previews/${previewDirectory(metadata.branch)}/pi-web`;

  execFileSync('pnpm', ['run', 'build'], {
    cwd: resolve('pi-web/client'), stdio: 'inherit',
    env: { ...process.env, NODE_ENV: 'production', NEXT_TELEMETRY_DISABLED: '1', PAGES_BASE_PATH: base, BUILD_SHA: metadata.sha },
  });
  await rm(output, { recursive: true, force: true });
  await mkdir(output, { recursive: true });
  await cp('pi-web/client/out', output, { recursive: true });
  await emitInstanceBuild(output, instance);
  const workflow = await buildWorkflowWorker(output);
  const source = await buildSourceSearchWorker(output);
  const runtime = await build({ entryPoints: ['hosted/pi-web-runtime.ts'], outfile: `${output}/extension-runtime.js`, bundle: true, format: 'esm', platform: 'browser', target: ['chrome120', 'safari16.4'], minify: true, sourcemap: 'linked', sourcesContent: false, metafile: true, plugins: [portableDevframePlugin], define: { ...workflow.define, ...source.define, PI_WEB_BUILD_SHA: JSON.stringify(metadata.sha), PI_WEB_INSTANCE_CONFIG: instance ? JSON.stringify(instance.text) : 'undefined' } });

  assertPortableDevframeBundle(runtime, { allowPiProviderEnv: true });
  await compactSourceMaps(output);
  await writeFile(`${output}/THIRD_PARTY_LICENSES.txt`, await bundleLicenses({ inputs: { ...runtime.metafile.inputs, ...workflow.metafile.inputs, ...source.metafile.inputs } }));
  await cp('pi-web/LICENSE', `${output}/PI_WEB_LICENSE.txt`);
  await writeFile(`${output}/build.json`, JSON.stringify({ ...metadata, basePath: `${base}/`, demo: false, upstream: { repository: 'agegr/pi-web', commit: '432366bd510c72ce7b678a6cb1220f9cac1ed56c' } }) + '\n');

  if (await payloadSize(output) > 12 * 1024 * 1024) throw new Error('Pi Web client exceeds its 12 MiB payload budget.');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await buildPiWeb({
    branch: process.env.GITHUB_REF_NAME ?? execFileSync('git', ['branch', '--show-current'], { encoding: 'utf8' }).trim(),
    sha: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  }, process.env.PI_WEB_OUTDIR);
}
