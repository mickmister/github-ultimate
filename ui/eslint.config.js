// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

module.exports = defineConfig([
  expoConfig,
  {
    ignores: ['dist/*'],
  },
  {
    // Reanimated shared values are mutable cells, not immutable React state.
    files: ['src/components/chat/conversation.tsx', 'src/components/drawer-layout.tsx'],
    rules: { 'react-hooks/immutability': 'off' },
  },
  {
    // Gesture.Pan registers deferred callbacks; runOnJS does not run in render.
    files: ['src/components/drawer-layout.tsx'],
    rules: { 'react-hooks/refs': 'off' },
  },
]);
