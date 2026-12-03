import { defineConfig, devices } from '@playwright/test';
export default defineConfig({
  testDir: './tests/browser-support', testMatch: 'witness.spec.ts',
  outputDir: process.env.PI_BROWSER_RESULTS ?? 'test-results/capture-witness',
  workers: 1, retries: 1, reporter: [['./tests/browser-support/reporter.ts']],
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], launchOptions: { args: ['--no-sandbox'] } } }],
});
