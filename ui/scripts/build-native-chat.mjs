import { build } from 'esbuild';
import { mkdir, writeFile } from 'node:fs/promises';
import { portableDevframePlugin, assertPortableDevframeBundle } from '../../scripts/portable-devframe.mjs';

// Pi's portable entry includes optional Node auth discovery behind variable
// imports. Prebundle/tree-shake the official browser condition before Metro,
// as the legacy native app does for portable workflow definitions. No SDK forks.
const result = await build({
  absWorkingDir: new URL('../', import.meta.url).pathname,
  entryPoints: ['../hosted/pi-chat-core.ts'], bundle: true, platform: 'browser',
  format: 'esm', target: 'es2022', write: false, metafile: true,
});
const forbidden = Object.keys(result.metafile.inputs).filter(path => /(?:node:|\/node\.js$|\/node_modules\/@aws-sdk\/credential-provider-node\/|\/pi-workflow-tools\.ts$)/.test(path));

if (forbidden.length) throw Error(`Nonportable native chat inputs: ${forbidden.join(', ')}`);

await mkdir(new URL('../.generated/', import.meta.url), { recursive: true });
await writeFile(new URL('../.generated/pi-chat.mjs', import.meta.url), result.outputFiles[0].contents);
const definitions = await build({ absWorkingDir: new URL('../../', import.meta.url).pathname, entryPoints: ['@mickmister/workflow-tools/definitions'], bundle: true, platform: 'browser', format: 'esm', target: 'es2022', write: false, metafile: true, plugins: [portableDevframePlugin] });

assertPortableDevframeBundle(definitions);
await writeFile(new URL('../.generated/workflow-definitions.mjs', import.meta.url), definitions.outputFiles[0].contents);
