import type { StorybookConfig } from '@storybook/react-vite';
import { fileURLToPath } from 'node:url';

const config: StorybookConfig = {
  framework: '@storybook/react-vite',
  core: { disableTelemetry: true, allowedHosts: ['.jamtools.dev'] },
  stories: ['../stories/**/*.stories.tsx'],
  staticDirs: ['../public'],
  async viteFinal(config) {
    config.server = { ...config.server, allowedHosts: ['.jamtools.dev', 'localhost', '127.0.0.1'], ...(process.env.STORYBOOK_PREVIEW ? { hmr: false } : {}) };
    config.resolve = { ...config.resolve, alias: { ...config.resolve?.alias, '@': fileURLToPath(new URL('../', import.meta.url)) } };
    config.define = { ...config.define, 'process.env.NEXT_PUBLIC_BASE_PATH': JSON.stringify(''), 'process.env.NEXT_PUBLIC_APP_VERSION': JSON.stringify('storybook') };
    return config;
  },
};
export default config;
