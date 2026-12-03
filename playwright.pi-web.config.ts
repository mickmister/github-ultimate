import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
process.env.PI_BROWSER_RUN ??= `local-${randomUUID()}`;
process.env.PI_BROWSER_SOURCE ??= execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
process.env.PI_BROWSER_RESULTS ??= `test-results/browser-private/${process.env.PI_BROWSER_RUN}/results`;
import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './tests/pi-web', outputDir: process.env.PI_BROWSER_RESULTS ?? './test-results/pi-web', workers: 1,
  timeout: 45000, reporter: [['./tests/browser-support/reporter.ts']],
  use: { locale: 'en-US', trace: 'off' },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'], launchOptions: { args: ['--no-sandbox'] } } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
  ],
});
