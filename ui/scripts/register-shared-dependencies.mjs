import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';

// Node's strip-types test runner does not read tsconfig paths or Metro's
// nodeModulesPaths. Shared source outside ui/ must use this package's declared
// production dependencies, just as the production Metro resolver does.
const owner = new URL('../package.json', import.meta.url);
const dependencies = new Set(Object.keys(JSON.parse(readFileSync(owner, 'utf8')).dependencies));

registerHooks({
  resolve(specifier, context, nextResolve) {
    const name = specifier.startsWith('@') ? specifier.split('/').slice(0, 2).join('/') : specifier.split('/')[0];

    if (dependencies.has(name)) return nextResolve(specifier, { ...context, parentURL: owner.href });

    return nextResolve(specifier, context);
  },
});
