import { build } from 'esbuild';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { portableDevframePlugin, assertPortableDevframeBundle } from './portable-devframe.mjs';

// Metro does not tree-shake the unused Node hash imported by devframe/rpc.
// Bundle the installed definitions first, using the extension's portability
// gate. Never substitute a crypto stub or duplicate the capability definitions.
const root = fileURLToPath(new URL('../', import.meta.url));
const output = new URL('../mobile/.generated/workflow-definitions.mjs', import.meta.url);
const result = await build({
  absWorkingDir: root, entryPoints: ['@mickmister/workflow-tools/definitions'],
  bundle: true, platform: 'browser', format: 'esm', target: 'es2020',
  write: false, metafile: true, plugins: [portableDevframePlugin],
});

assertPortableDevframeBundle(result);
await mkdir(new URL('./', output), { recursive: true });
await writeFile(output, result.outputFiles[0].contents);
