import { defineConfig } from 'vite-plus';

// Static checks only: Expo/Metro still owns development and platform exports.
export default defineConfig({
  check: { fmt: false },
  lint: {
    options: { typeAware: true, typeCheck: true },
    ignorePatterns: ['dist/**', 'dist-native/**', '.expo/**'],
    plugins: ['typescript', 'react', 'unicorn', 'oxc'],
    rules: { 'no-debugger': 'error', 'no-unreachable': 'error' },
    overrides: [
      {
        // Reanimated shared values are intentionally mutable UI-thread cells.
        files: ['src/components/chat/conversation.tsx', 'src/components/drawer-layout.tsx'],
        rules: { 'react/immutability': 'off' },
      },
      {
        // Gesture.Pan registers callbacks; runOnJS does not invoke refs in render.
        files: ['src/components/drawer-layout.tsx'],
        rules: { 'react/refs': 'off' },
      },
      {
        files: ['tests/*.test.mts'],
        // node:test owns execution and reports async test failures itself.
        rules: { 'typescript/no-floating-promises': ['warn', { allowForKnownSafeCalls: [{ from: 'package', name: 'test', package: 'node' }] }] },
      },
    ],
  },
});
