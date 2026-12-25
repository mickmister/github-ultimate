import { defineConfig, devices } from '@playwright/test';

export default defineConfig({ testDir: './tests/browser', testMatch: 'source-search.spec.ts', outputDir: './test-results/source-search', workers: 1, timeout: 90_000,
  use: { trace: 'off', screenshot: 'off', video: 'off' }, projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }, { name: 'webkit-mobile', use: { ...devices['iPhone 13'] } }] });
