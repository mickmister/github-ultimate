// Run from the isolated ui package; build the same full browser adapter as Pi Web.
import { mkdir, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { portableDevframePlugin, assertPortableDevframeBundle } from './portable-devframe.mjs';
process.chdir(fileURLToPath(new URL('..', import.meta.url)));
const { build } = await import('esbuild');
const { buildWorkflowWorker } = await import('./build-workflow-worker.mjs');
const { buildSourceSearchWorker } = await import('./build-source-search-worker.mjs');
const output = 'ui/public/pi-runtime';
await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });
const workflow = await buildWorkflowWorker(output), source = await buildSourceSearchWorker(output);
const result = await build({ entryPoints: ['hosted/pi-web-runtime.ts'], outfile: `${output}/extension-runtime.js`, bundle: true, format: 'esm', platform: 'browser', target: ['chrome120', 'safari16.4'], minify: true, metafile: true, plugins: [portableDevframePlugin], define: { ...workflow.define, ...source.define, PI_WEB_BUILD_SHA: JSON.stringify(process.env.GITHUB_SHA || 'development') } });
assertPortableDevframeBundle(result, { allowPiProviderEnv: true });
