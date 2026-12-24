import { defineConfig, devices } from '@playwright/test';

export default defineConfig({ testDir: './tests', testMatch: 'discussion-*.browser.spec.ts', outputDir: 'test-results/discussion', workers: 1, timeout: 60000, projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], launchOptions: { args: ['--no-sandbox'] } } }] });
