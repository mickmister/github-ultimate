import type { ConfigContext, ExpoConfig } from 'expo/config';
export default ({ config }: ConfigContext): ExpoConfig => {
  const projectId = process.env.EXPO_PROJECT_ID || 'c198f19d-590b-4362-85f8-9e48c34db45a';
  return { ...config, name: 'Alohak', slug: 'alohak', scheme: 'alohak',
    owner: process.env.EXPO_OWNER,
    extra: { ...config.extra, eas: { projectId } },
    updates: { url: `https://u.expo.dev/${projectId}` },
    runtimeVersion: { policy: 'fingerprint' },
  };
};
