import type { Persistence, Runtime, Workspace } from './contracts';
// Native connected messaging deliberately unavailable until an Expo-native
// credential-host transport and durable cache binding are supplied. No keys or
// browser-extension shims belong in the React Native application.
export const persistence: Persistence = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
export function initialWorkspace(): Workspace | undefined { return undefined; }
export function selectWorkspace(_workspace: Workspace) {}
export function onBackground(_flush: () => void) { return () => {}; }
export function loadRuntime(): Promise<Runtime> {
  return Promise.reject(Error('Native connected chat is not available: this build needs an Expo-native credential-host transport and durable local-cache adapter. Use the web deployment with an approved credential host.'));
}
