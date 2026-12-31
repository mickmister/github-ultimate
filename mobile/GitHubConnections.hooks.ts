import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import type { ConnectionRequest, Installation, PublicConnection, Repository } from '../src/connections';
import { github } from './github';

export function useGitHubConnections() {
  const [connections, setConnections] = useState<PublicConnection[]>([]);
  const [name, setName] = useState(''), [appId, setAppId] = useState(''), [clientId, setClientId] = useState(''), [pat, setPat] = useState('');
  const [installations, setInstallations] = useState<Record<string, Installation[]>>({});
  const [repositories, setRepositories] = useState<Record<string, Repository[]>>({});
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [setupHelp, setSetupHelp] = useState(false);
  const [active, setActive] = useState(AppState.currentState === 'active');
  const reload = async () => setConnections(await github.settings({ operation: 'list' }) as PublicConnection[]);

  useEffect(() => {
    void reload().catch(() => setError('Native connection storage is unavailable. Unlock the device and retry.'));
    const subscription = AppState.addEventListener('change', state => setActive(state === 'active'));

    return () => subscription.remove();
  }, []);

  async function run(request: ConnectionRequest, receive?: (result: unknown) => void) {
    setBusy(true); setError('');

    try { const result = await github.settings(request);

      receive?.(result); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Connection operation failed. Retry explicitly.'); }
    finally { try { await reload(); } catch { setError('Native connection storage is unavailable. Unlock the device and retry.'); }

      setBusy(false); }
  }

  useEffect(() => {
    if (!active || busy || error) return;

    const pending = connections.filter(record => record.pending).sort((a, b) => a.pending!.nextPollAt - b.pending!.nextPollAt)[0];

    if (!pending) return;

    const timer = setTimeout(() => { void run({ operation: 'poll', id: pending.id }); }, Math.max(1000, pending.pending!.nextPollAt - Date.now()));

    return () => clearTimeout(timer);
  }, [active, busy, connections, error]);

  const action = (request: ConnectionRequest, receive?: (result: unknown) => void) => () => { void run(request, receive); };

  return { connections, name, setName, appId, setAppId, clientId, setClientId, pat, setPat, installations, setInstallations, repositories, setRepositories, busy, error, setError, setupHelp, setSetupHelp, action };
}
