import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';
const local = (path: string) => fileURLToPath(new URL(path, import.meta.url));
export default defineConfig({
  resolve: { alias: [
    { find: '@', replacement: local('./src') },
    { find: /^react$/, replacement: local('./node_modules/react/index.js') },
    { find: /^react\/jsx-runtime$/, replacement: local('./node_modules/react/jsx-runtime.js') },
    { find: /^react-test-renderer$/, replacement: local('./node_modules/react-test-renderer/index.js') },
    // Only platform module acquisition is replaced. Tests explicitly inject the
    // actual native runtime with controlled privileged services, not a global.
    { find: /^\.\/runtime$/, replacement: local('./tests/no-default-runtime.ts') },
  ] },
  test: { include: ['ui/tests/**/*.test.tsx'], maxWorkers: 1 },
});
