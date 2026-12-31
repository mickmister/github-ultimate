/** devframe/rpc 1.4.0 imports a Node-only hash for an unused validation cache.
 * Permit that import to be tree-shaken, never shim it. Every caller must gate
 * the final metafile so reachable Node code fails the browser/Worker build. */
export const portableDevframePlugin = { name: 'portable-devframe-rpc', setup(builder) {
  builder.onResolve({ filter: /^node:crypto$/ }, args => args.importer.includes('/devframe/dist/validation-')
    ? { path: 'node:crypto', external: true, sideEffects: false } : undefined);
  } };

export function assertPortableDevframeBundle(result, { allowPiProviderEnv = false } = {}) {
  if (!result.metafile) throw Error('Portable bundle verification requires a metafile.');

  for (const [path, output] of Object.entries(result.metafile.outputs)) {
    if (output.imports.some(value => {
      if (!value.external) return false;

      // The existing full Pi runtime has a guarded Node environment probe. It is
      // not part of the source adapters; never allow Devframe or another module
      // to introduce a reachable Node import under this narrow exception.
      if (allowPiProviderEnv && value.path === 'node:fs' && value.kind === 'require-call') {
        const importers = Object.entries(result.metafile.inputs).filter(([, input]) => input.imports.some(item => item.path === 'node:fs'));

        return !importers.length || importers.some(([name]) => !name.endsWith('/@earendil-works/pi-ai/dist/utils/provider-env.js'));
      }

      return true;
    })) throw Error(`Unresolved runtime import in ${path}`);
  }

  if (Object.keys(result.metafile.inputs).some(path => /devframe\/dist\/(node|adapters)/.test(path))) throw Error('Devframe Node host leaked into portable source tools.');
}
