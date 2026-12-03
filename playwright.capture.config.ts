import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
process.env.PI_BROWSER_RUN ??= `local-${randomUUID()}`;
process.env.PI_BROWSER_SOURCE ??= execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
process.env.PI_BROWSER_RESULTS ??= `test-results/browser-private/${process.env.PI_BROWSER_RUN}/results`;
import { defineConfig, devices } from '@playwright/test';
export default defineConfig({
  testDir: './tests/browser-support', testMatch: 'witness.spec.ts',
  outputDir: process.env.PI_BROWSER_RESULTS,
  workers: 1, retries: 1, reporter: [['./tests/browser-support/reporter.ts']],
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], launchOptions: { args: ['--no-sandbox'] } } }],
});
