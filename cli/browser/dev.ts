import { createHash } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { build } from 'esbuild';
import { buildWorkflowWorker } from '../../scripts/build-workflow-worker.mjs';
import { buildSourceSearchWorker } from '../../scripts/build-source-search-worker.mjs';

const id = createHash('sha256').update(resolve('.')).digest('hex').slice(0, 10);
const port = 31000 + parseInt(id.slice(0, 4), 16) % 20000;
const output = resolve('pi-web/client/.browser-dev', id);
await mkdir(output, { recursive: true });
const workflow = await buildWorkflowWorker(output), source = await buildSourceSearchWorker(output);
await build({ entryPoints: ['hosted/pi-web-runtime.ts'], outfile: `${output}/extension-runtime.js`, bundle: true,
  format: 'esm', platform: 'browser', target: ['chrome120', 'safari16.4'],
  define: { ...workflow.define, ...source.define, PI_WEB_BUILD_SHA: JSON.stringify(execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()) } });
// Next rewrites are unavailable for static export. Serve runtime assets from a
// dedicated worktree-local public directory, not a generated shared release build.
const { cp } = await import('node:fs/promises');
await cp(output, resolve('pi-web/client/public'), { recursive: true });
await writeFile(resolve('pi-web/client/.browser-tsconfig.json'), JSON.stringify({ extends: './tsconfig.json', compilerOptions: { incremental: false }, include: ['next-env.d.ts', '**/*.ts', '**/*.tsx'], exclude: ['node_modules', '.next', '.browser-dev'] }));
console.log(`Pi Web preview: http://127.0.0.1:${port}/ (real runtime; configure native/extension grants separately)`);
const child = spawn('npm', ['exec', '--', 'next', 'dev', '-H', '127.0.0.1', '-p', String(port)], {
  cwd: resolve('pi-web/client'), stdio: 'inherit',
  env: { ...process.env, PI_WEB_DIST_DIR: `.browser-dev/${id}/next`, PI_WEB_TSCONFIG: '.browser-tsconfig.json', NEXT_TELEMETRY_DISABLED: '1' },
});
process.on('SIGINT', () => child.kill('SIGINT')); process.on('SIGTERM', () => child.kill('SIGTERM'));
process.exitCode = await new Promise<number>(done => child.once('exit', code => done(code ?? 1)));
