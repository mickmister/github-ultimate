// The private canonical candidate intentionally distributes portable TypeScript.
// Node refuses native stripping under node_modules; Playwright also leaves
// dependencies untransformed. Adapt only this installed package, not all deps.
import { registerHooks, stripTypeScriptTypes } from 'node:module';
import { readFileSync, realpathSync } from 'node:fs';
import { dirname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(realpathSync(fileURLToPath(import.meta.resolve('@mickmister/workflow-tools/definitions'))));
registerHooks({
  load(url, context, nextLoad) {
    if (!url.startsWith('file:')) return nextLoad(url, context);
    const path = fileURLToPath(url);
    if (!path.startsWith(root + sep) || !path.endsWith('.ts')) return nextLoad(url, context);
    return {
      format: 'module', shortCircuit: true,
      source: stripTypeScriptTypes(readFileSync(path, 'utf8'), { mode: 'strip', sourceUrl: url }),
    };
  },
});
