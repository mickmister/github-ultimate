import type { Metafile } from 'esbuild';

export function buildSourceSearchWorker(output: string): Promise<{ define: Record<string, string>; metafile: Metafile }>;
