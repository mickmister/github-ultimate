import { spawn, execFileSync } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { publish } from './private-upload.ts';

const source = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
const run = `${process.env.GITHUB_RUN_ID ?? 'local'}-${randomUUID()}`;
const directory = resolve('test-results/browser-private', run);
await mkdir(directory, { recursive: true, mode: 0o700 });
const env: NodeJS.ProcessEnv = { ...process.env, PI_BROWSER_SOURCE: source, PI_BROWSER_RUN: run, PI_BROWSER_RESULTS: resolve(directory, 'results') };
// Publication credentials are host-only: neither test workers nor browser children inherit them.
for (const key of Object.keys(env)) if (/^PI_DIAGNOSTIC_|^AWS_/.test(key)) delete env[key];
const args = process.argv.slice(2);
const command = args.shift();
if (!command) throw Error('Usage: browser:verify <executable> [arguments...]');
const log = createWriteStream(resolve(directory, 'command.log'), { mode: 0o600 });
if ((args.includes('playwright') && args.includes('test')) || (args[0] === 'run' && args[1]?.startsWith('test:'))) args.push('--output', env.PI_BROWSER_RESULTS!);
const child = spawn(command, args, { env, stdio: ['inherit', 'pipe', 'pipe'] });
let logBytes = 0;
for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk: Buffer) => {
  if (logBytes < 2 * 1024 * 1024) log.write(chunk.subarray(0, 2 * 1024 * 1024 - logBytes));
  logBytes += chunk.length;
});
const code = await new Promise<number>(done => {
  child.once('error', () => done(127));
  child.once('close', (code, signal) => done(code ?? (signal === 'SIGINT' ? 130 : 143)));
});
await new Promise<void>(done => log.end(done));
const identity = { source, run, attempt: process.env.GITHUB_RUN_ATTEMPT ?? '1', evidence: process.env.CI ? 'ci' : (process.env.PI_BROWSER_EVIDENCE ?? 'local-unclassified') };
await writeFile(resolve(directory, 'run.json'), JSON.stringify({ ...identity, command, args, exitCode: code }));
let publication;
try { publication = await publish(directory, identity); }
catch { publication = { status: 'upload-failed', receipts: [] }; }
await writeFile(resolve(directory, 'publication.json'), JSON.stringify(publication, null, 2));
// Only health and a local path are public; receipts/test identity stay private.
console.log(JSON.stringify({ testExitCode: code, publication: publication.status, directory }));
process.exitCode = code;
