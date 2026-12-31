import type { BuildResult, Plugin } from 'esbuild';

export const portableDevframePlugin: Plugin;
export function assertPortableDevframeBundle(result: BuildResult, options?: { allowPiProviderEnv?: boolean }): void;
