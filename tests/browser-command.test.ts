import { test, expect } from 'vitest';
import { spawn } from 'node:child_process';
import { readFile, rm } from 'node:fs/promises';

async function command(args: string[], seconds = '10', cancel = false) {
  const child = spawn(process.execPath, ['--experimental-strip-types', 'cli/browser/run.ts', process.execPath, '-e', ...args], {
    env: { ...process.env, PI_BROWSER_SECONDS: seconds, PI_DIAGNOSTIC_S3_ACCESS_KEY_ID: '', AWS_SECRET_ACCESS_KEY: 'must-not-leak' }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = ''; child.stdout.on('data', chunk => stdout += chunk);
  let stderr = ''; child.stderr.on('data', chunk => stderr += chunk);
  // A bounded delay here tests wrapper signal handling, not application readiness.
  const timer = cancel ? setTimeout(() => child.kill('SIGTERM'), 1000) : undefined;
  const code = await new Promise<number | null>(done => child.once('close', done));
  clearTimeout(timer);
  expect(stderr).not.toContain('must-not-leak');
  const report = JSON.parse(stdout.trim());
  return { code, report };
}
test('nonzero verdict, credential stripping, unique repeated invocation, and hash manifest survive finalization', async () => {
  const directories: string[] = [];
  try {
    for (let i = 0; i < 2; i++) {
      const { code, report } = await command(["if(process.env.AWS_SECRET_ACCESS_KEY) process.exit(99); process.exit(7)"]);
      directories.push(report.directory); expect(code).toBe(7); expect(report.publication).toBe('missing-grant');
      const manifest = JSON.parse(await readFile(`${report.directory}/manifest.json`, 'utf8'));
      expect(manifest.files.map((f: { path: string }) => f.path)).toContain('command.log');
      expect(manifest.files.every((f: { sha256: string }) => /^[a-f0-9]{64}$/.test(f.sha256))).toBe(true);
    }
    expect(directories[0]).not.toBe(directories[1]);
  } finally { await Promise.all(directories.map(path => rm(path, { recursive: true, force: true }))); }
});
test.each([false, true])('deadline/cancellation finalizes independently (signal=%s)', async cancel => {
  const { code, report } = await command(['setInterval(()=>{},100)'], cancel ? '10' : '0.3', cancel);
  try { expect(code).toBe(cancel ? 143 : 124); expect(report.publication).toBe('missing-grant'); expect(JSON.parse(await readFile(`${report.directory}/run.json`, 'utf8')).exitCode).toBe(code); }
  finally { await rm(report.directory, { recursive: true, force: true }); }
}, 20000);

test('upload failure is separate from nonzero child verdict', async () => {
  const child = spawn(process.execPath, ['--experimental-strip-types', 'cli/browser/run.ts', process.execPath, '-e', 'process.exit(9)'], {
    env: { ...process.env, PI_BROWSER_SECONDS: '10', PI_DIAGNOSTIC_S3_ENDPOINT: 'http://invalid.example', PI_DIAGNOSTIC_S3_BUCKET: 'private', PI_DIAGNOSTIC_S3_PREFIX: 'diagnostic', PI_DIAGNOSTIC_S3_REGION: 'us-east-1', PI_DIAGNOSTIC_S3_ACCESS_KEY_ID: 'fixture', PI_DIAGNOSTIC_S3_SECRET_ACCESS_KEY: 'fixture' }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = ''; child.stdout.on('data', chunk => stdout += chunk);
  const code = await new Promise(done => child.once('close', done));
  const report = JSON.parse(stdout.trim());
  try { expect(code).toBe(9); expect(report.publication).toBe('upload-failed'); }
  finally { await rm(report.directory, { recursive: true, force: true }); }
});
