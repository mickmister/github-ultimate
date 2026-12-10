import Constants from 'expo-constants';
import type { Persistence, Runtime, Workspace } from './contracts';
export const persistence: Persistence = {
  getItem: key => { try { return localStorage.getItem(key); } catch { return null; } },
  setItem: (key, value) => localStorage.setItem(key, value),
  removeItem: key => { try { localStorage.removeItem(key); } catch { /* storage disabled */ } },
};
export function initialWorkspace(): Workspace | undefined {
  const params = new URLSearchParams(location.search);
  const repository = params.get('repository'), workspace = params.get('workspace');
  return repository && workspace ? { repository, workspace } : undefined;
}
export function selectWorkspace(workspace: Workspace) {
  const url = new URL(location.href); url.searchParams.set('repository', workspace.repository); url.searchParams.set('workspace', workspace.workspace);
  history.replaceState(history.state, '', url);
}
export function onBackground(flush: () => void) {
  const hidden = () => { if (document.visibilityState === 'hidden') flush(); };
  window.addEventListener('pagehide', flush); document.addEventListener('visibilitychange', hidden);
  return () => { window.removeEventListener('pagehide', flush); document.removeEventListener('visibilitychange', hidden); };
}
let loading: Promise<Runtime> | undefined;
export function loadRuntime(): Promise<Runtime> {
  return loading ??= new Promise((resolve, reject) => {
    const script = document.createElement('script'); script.type = 'module';
    const base = Constants.expoConfig?.experiments?.baseUrl || '';
    script.src = `${base}/extension-runtime.js`;
    script.onload = () => {
      const runtime = (window as unknown as { piWebExtension?: Runtime }).piWebExtension;
      if (runtime?.protocolVersion !== 2) { loading = undefined; reject(Error('Runtime build mismatch. Reload this page.')); return; }
      resolve(runtime);
    };
    script.onerror = () => { loading = undefined; reject(Error('Could not load chat runtime. Check the deployment and credential host.')); };
    document.head.append(script);
  });
}
