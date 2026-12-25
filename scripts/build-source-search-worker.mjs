import { build } from 'esbuild';
import { basename } from 'node:path';

export async function buildSourceSearchWorker(output) {
  const worker = await build({ entryPoints: ['hosted/source-search-worker.ts'], outdir: output, entryNames: 'source-search-worker-[hash]', bundle: true, format: 'esm', platform: 'browser', target: ['chrome120', 'safari16.4'], minify: true, metafile: true });
  const file = Object.entries(worker.metafile.outputs).find(([, value]) => value.entryPoint === 'hosted/source-search-worker.ts');

  if (!file) throw Error('Source search worker output missing.');

  return { define: { SOURCE_SEARCH_WORKER_URL: JSON.stringify(`./${basename(file[0])}`) }, metafile: worker.metafile };
}
