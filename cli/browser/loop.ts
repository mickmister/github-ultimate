import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';

const [mode = 'fast', ...args] = process.argv.slice(2);
if (!['fast', 'headed', 'build', 'dev'].includes(mode)) throw Error('Usage: loop.ts fast|headed|build|dev [Playwright arguments]');
const id = createHash('sha256').update(resolve('.')).digest('hex').slice(0, 12);
const env: NodeJS.ProcessEnv = { ...process.env, PI_WEB_BUILD_DIR: resolve('hosted-dist/browser-loop', id), ...(mode === 'headed' ? { PI_BROWSER_HEADED: '1' } : {}) };
async function run(args: string[]) {
  const child = spawn(process.execPath, ['--experimental-strip-types', ...args], { env, stdio: 'inherit' });
  const stop = () => child.kill('SIGTERM');
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
  try { return await new Promise<number>(done => { child.once('error', () => done(127)); child.once('close', code => done(code ?? 143)); }); }
  finally { process.off('SIGINT', stop); process.off('SIGTERM', stop); }
}
// One bounded finalization wrapper owns build + browser child; no deploy, no shared Next output.
if (!process.env.PI_BROWSER_LOOP_INNER) {
  process.env.PI_BROWSER_LOOP_INNER = '1'; env.PI_BROWSER_LOOP_INNER = '1';
  process.exitCode = await run(['cli/browser/run.ts', process.execPath, '--experimental-strip-types', 'cli/browser/loop.ts', mode, ...args]);
} else {
  const built = await run(['cli/browser/build.ts']);
  process.exitCode = built || (mode === 'build' ? 0 : mode === 'dev' ? await run(['cli/browser/serve.ts']) : await run(['node_modules/@playwright/test/cli.js', 'test', '--config', 'playwright.pi-web.config.ts', '--project', 'chromium', '--workers', '1', ...(mode === 'headed' ? ['--headed'] : []), ...args]));
}
