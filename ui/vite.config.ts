import { defineConfig } from 'vite-plus';

// Static checks only: Expo/Metro still owns development and platform exports.
export default defineConfig({
  check: { fmt: false },
  lint: {
    options: { typeAware: true, typeCheck: true },
    ignorePatterns: ['dist/**', 'dist-native/**', '.expo/**'],
    plugins: ['typescript', 'react', 'unicorn', 'oxc'],
    rules: { 'no-debugger': 'error', 'no-unreachable': 'error' },
  },
});
