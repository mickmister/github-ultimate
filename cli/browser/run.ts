import { spawn, execFileSync } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { publish } from './private-upload.ts';
import { collect } from './manifest.ts';

const seconds = Number(process.env.PI_BROWSER_SECONDS ?? 600);
if (!Number.isFinite(seconds) || seconds <= 0 || seconds > 3600) throw Error('PI_BROWSER_SECONDS must be positive and at most 3600');
const source = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
const run = `local-${randomUUID()}`;
const directory = resolve('test-results/browser-private', run);
await mkdir(directory, { recursive: true, mode: 0o700 });
const env: NodeJS.ProcessEnv = { ...process.env, PI_BROWSER_SOURCE: source, PI_BROWSER_RUN: run, PI_BROWSER_RESULTS: resolve(directory, 'results') };
for (const key of Object.keys(env)) if (/^PI_DIAGNOSTIC_|^AWS_/.test(key)) delete env[key];
const args = process.argv.slice(2), command = args.shift();
if (!command) throw Error('Usage: node --experimental-strip-types cli/browser/run.ts <executable> [arguments...]');
const log = createWriteStream(resolve(directory, 'command.log'), { mode: 0o600 });
if ((args.includes('playwright') && args.includes('test')) || (args[0] === 'run' && args[1]?.startsWith('test:'))) args.push('--output', env.PI_BROWSER_RESULTS!);
const child = spawn(command, args, { env, detached: process.platform !== 'win32', stdio: ['inherit', 'pipe', 'pipe'] });
let logBytes = 0, cancelled = 0;
for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk: Buffer) => {
  if (logBytes < 2 * 1024 * 1024) log.write(chunk.subarray(0, 2 * 1024 * 1024 - logBytes));
  logBytes += chunk.length;
});
const kill = (signal: NodeJS.Signals) => { try { if (child.pid) process.kill(process.platform === 'win32' ? child.pid : -child.pid, signal); } catch { /* Already settled. */ } };
let escalation: NodeJS.Timeout | undefined;
const stop = (code: number) => { if (cancelled) return; cancelled = code; kill('SIGTERM'); escalation = setTimeout(() => kill('SIGKILL'), 10000); };
const interrupt = () => stop(130), terminate = () => stop(143);
process.on('SIGINT', interrupt); process.on('SIGTERM', terminate);
const timer = setTimeout(() => stop(124), seconds * 1000);
const code = await new Promise<number>(done => {
  child.once('error', () => done(127));
  child.once('close', code => done(cancelled || code || (code === 0 ? 0 : 143)));
});
clearTimeout(timer); clearTimeout(escalation);
await new Promise<void>(done => log.end(done));
const identity = { source, run, attempt: process.env.GITHUB_RUN_ATTEMPT ?? '1' };
await writeFile(resolve(directory, 'run.json'), JSON.stringify({ ...identity, command, args, exitCode: code, identityAuthority: 'local-observation-not-host-attestation' }));
let publication;
try {
  await writeFile(resolve(directory, 'manifest.json'), JSON.stringify(await collect(directory, identity)));
  publication = await publish(directory, identity);
} catch { publication = { status: 'upload-failed', receipts: [] }; }
await writeFile(resolve(directory, 'publication.json'), JSON.stringify(publication, null, 2));
process.off('SIGINT', interrupt); process.off('SIGTERM', terminate);
console.log(JSON.stringify({ testExitCode: code, publication: publication.status, directory }));
process.exitCode = code;
