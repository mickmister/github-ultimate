import { spawnSync } from 'node:child_process';
import { cpus } from 'node:os';

const cases = [
  { name: 'tsc', command: ['pnpm', 'run', 'check:tsc'] },
  { name: 'expo-lint-uncached', command: ['pnpm', 'run', 'lint:expo', '--no-cache'] },
  { name: 'vp-typecheck', command: ['pnpm', 'exec', 'vp', 'check', '--no-fmt', '--no-lint'] },
  { name: 'vp-check', command: ['pnpm', 'run', 'check'] },
];
// Alternate commands across three rounds, without parallel work or task caches.
const results = cases.map((entry) => ({ ...entry, samples: [] as number[], statuses: [] as (number | string)[] }));
for (let run = 0; run < 3; run++) {
  for (const entry of results) {
    const start = performance.now();
    const result = spawnSync(entry.command[0], entry.command.slice(1), {
      cwd: new URL('../', import.meta.url), encoding: 'utf8', timeout: 60_000,
      maxBuffer: 4 * 1024 * 1024, env: { ...process.env, CI: '1', EXPO_NO_TELEMETRY: '1' },
    });
    entry.samples.push(Math.round(performance.now() - start));
    entry.statuses.push(result.error?.message ?? result.signal ?? result.status ?? 'unknown');
    console.error(`${entry.name} run ${run + 1}: ${entry.samples.at(-1)} ms, status ${entry.statuses.at(-1)}`);
    if (result.error || result.signal) console.error(result.error, result.stderr);
  }
}
console.log(JSON.stringify({ node: process.version, cpu: cpus()[0]?.model, runs: 3, results: results.map((entry) => ({
  ...entry, medianMs: [...entry.samples].sort((a, b) => a - b)[1],
})) }, null, 2));
// The old Expo lint baseline has existing errors. Record failures, do not hide them.
if (results.filter((entry) => entry.name !== 'expo-lint-uncached').some((entry) => entry.statuses.some((status) => status !== 0))) process.exitCode = 1;
