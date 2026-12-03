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
