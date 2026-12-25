import { build } from 'esbuild';
import { buildWorkflowWorker } from './build-workflow-worker.mjs';
import { buildSourceSearchWorker } from './build-source-search-worker.mjs';
import { portableDevframePlugin, assertPortableDevframeBundle } from './portable-devframe.mjs';
import { compactSourceMaps } from './compact-source-maps.mjs';
import { bundleLicenses } from './bundle-licenses.mjs';
import { writeFile } from 'node:fs/promises';

/** Same credential-host/BrowserChat runtime as Pi Web; Expo stays independent. */
export async function buildUiRuntime(output, sha) {
  const workflow = await buildWorkflowWorker(output);
  const source = await buildSourceSearchWorker(output);
  const runtime = await build({ entryPoints: ['hosted/pi-web-runtime.ts'], outfile: `${output}/extension-runtime.js`, bundle: true, format: 'esm', platform: 'browser', target: ['chrome120', 'safari16.4'], minify: true, sourcemap: 'linked', sourcesContent: false, metafile: true, plugins: [portableDevframePlugin], define: { ...workflow.define, ...source.define, PI_WEB_BUILD_SHA: JSON.stringify(sha), PI_WEB_INSTANCE_CONFIG: 'undefined' } });

  assertPortableDevframeBundle(runtime, { allowPiProviderEnv: true });
  await compactSourceMaps(output);
  await writeFile(`${output}/THIRD_PARTY_LICENSES.txt`, await bundleLicenses({ inputs: { ...runtime.metafile.inputs, ...workflow.metafile.inputs, ...source.metafile.inputs } }));
}
