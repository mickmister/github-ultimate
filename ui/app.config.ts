import type { ConfigContext, ExpoConfig } from 'expo/config';

export default ({ config }: ConfigContext): ExpoConfig => {
  const projectId = process.env.EXPO_PROJECT_ID || 'c198f19d-590b-4362-85f8-9e48c34db45a';
  const baseUrl = process.env.EXPO_BASE_URL;

  if (baseUrl && !/^\/[a-zA-Z0-9_/-]+$/.test(baseUrl)) throw new Error('Invalid EXPO_BASE_URL');

  return { ...config, ...(baseUrl ? { experiments: { ...config.experiments, baseUrl } } : {}), name: 'Alohak v3', slug: 'alohak', scheme: 'alohak-v3',
    ios: { ...config.ios, bundleIdentifier: 'dev.alohak.mobile.v3' },
    android: { ...config.android, package: 'dev.alohak.mobile.v3' },
    owner: process.env.EXPO_OWNER,
    extra: { ...config.extra, eas: { projectId } },
    updates: { url: `https://u.expo.dev/${projectId}` },
    runtimeVersion: { policy: 'fingerprint' },
  };
};
