import { build } from 'esbuild';
import { mkdir, copyFile } from 'node:fs/promises';

await mkdir('dist', { recursive: true });
await build({ entryPoints: ['worker.mjs'], outfile: 'dist/worker.js', bundle: true, format: 'esm', platform: 'browser', target: 'es2022' });
await copyFile('node_modules/@journeyapps/wa-sqlite/dist/wa-sqlite-async.wasm', 'dist/sqlite.wasm');
