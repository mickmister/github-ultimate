import { defineConfig } from 'vitest/config';

export default defineConfig({ test: { include: ['tests/workflow-rendered.browser.ts'], maxWorkers: 1 } });
