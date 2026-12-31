import { useEffect, useState } from 'react';
import { AppState, Linking, Pressable, Text, TextInput, View } from 'react-native';
import type { ConnectionRequest, Installation, PublicConnection } from '../../../src/connections';
import { reviewGitHub, reviewPrincipal } from './access';

export function GitHubSettings() {
  const [connections, setConnections] = useState<PublicConnection[]>([]);
  const [fields, setFields] = useState({ name: '', token: '', appId: '', clientId: '' });
  const [installations, setInstallations] = useState<Record<string, Installation[]>>({});
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [active, setActive] = useState(AppState.currentState === 'active');
  const reload = async () => setConnections(await reviewGitHub.settings({ operation: 'list' }) as PublicConnection[]);

  useEffect(() => {
    void reload().catch(() => setError('Unlock this device and retry loading GitHub connections.'));
    const subscription = AppState.addEventListener('change', state => setActive(state === 'active'));

    return () => subscription.remove();
  }, []);

  async function run(request: ConnectionRequest) {
    if (busy) return;

    setBusy(true); setError('');

    try {
      const result = await reviewGitHub.settings(request);

      if (request.operation === 'installations') setInstallations(old => ({ ...old, [request.id]: result as Installation[] }));

      if (['selectInstallation', 'disconnect', 'remove'].includes(request.operation) && 'id' in request) setInstallations(old => ({ ...old, [request.id]: [] }));

      if (request.operation === 'add' || request.operation === 'addPat') setFields({ name: '', token: '', appId: '', clientId: '' });
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'GitHub operation failed. Retry explicitly.'); }
    finally {
      await reload().catch(() => setError('Unlock this device and retry.'));
      setBusy(false);
    }
  }

  useEffect(() => {
    if (!active || busy || error) return;

    const pending = connections.filter(item => item.pending).sort((a, b) => a.pending!.nextPollAt - b.pending!.nextPollAt)[0];

    if (!pending) return;

    const timer = setTimeout(() => { void run({ operation: 'poll', id: pending.id }); }, Math.max(1000, pending.pending!.nextPollAt - Date.now()));

    return () => clearTimeout(timer);
  }, [active, busy, error, connections]);

  const button = (label: string, request: ConnectionRequest) => <Pressable key={label} accessibilityRole="button" disabled={busy} onPress={() => { void run(request); }} className="py-3"><Text className="text-foreground">{label}</Text></Pressable>;

  return <View className="p-4 gap-2 bg-background">
    <Text accessibilityRole="header" className="text-foreground text-xl">GitHub · this v3 device</Text>
    <Text className="text-muted-foreground">No credentials are imported. PATs and App device codes stay in this app’s secure storage. Reading needs Contents read permission. No App private key or client secret is needed. Enable device flow and expiring user tokens in your App.</Text>
    {Object.keys(fields).map(key => <View key={key}><Text className="text-foreground">{key}</Text><TextInput accessibilityLabel={`GitHub ${key}`} autoCapitalize="none" autoCorrect={false} secureTextEntry={key === 'token'} value={fields[key as keyof typeof fields]} onChangeText={value => setFields(old => ({ ...old, [key]: value }))} className="border border-border p-3 text-foreground" /></View>)}
    {button('Add PAT connection', { operation: 'addPat', name: fields.name.trim(), token: fields.token.trim() })}
    {button('Add GitHub App connection', { operation: 'add', name: fields.name.trim(), appId: Number(fields.appId), clientId: fields.clientId.trim() })}
    <Pressable accessibilityRole="button" onPress={() => setFields({ name: '', token: '', appId: '', clientId: '' })}><Text className="text-foreground">Clear entered secrets</Text></Pressable>
    {!!error && <Text accessibilityRole="alert" className="text-foreground">{error}</Text>}
    {connections.map(connection => <View key={connection.id} className="border border-border p-3 gap-2">
      <Text className="text-foreground">{connection.name} · {connection.authType === 'pat' ? 'PAT' : 'GitHub App'} · {connection.connected ? connection.user?.login : 'Sign-in required'}</Text>
      {!connection.connected && connection.authType !== 'pat' && button('Start device sign-in', { operation: 'start', id: connection.id })}
      {connection.pending && <><Text selectable className="text-foreground">Code: {connection.pending.userCode} · expires {new Date(connection.pending.expiresAt).toLocaleTimeString()}</Text><Pressable accessibilityRole="button" onPress={() => { void Linking.openURL('https://github.com/login/device').catch(() => setError('Could not open GitHub verification.')); }}><Text className="text-foreground">Open GitHub verification</Text></Pressable>{button('Check sign-in', { operation: 'poll', id: connection.id })}</>}
      {connection.connected && <>
        {connection.authType !== 'pat' && button('Load installations', { operation: 'installations', id: connection.id })}
        {installations[connection.id]?.length === 0 && <Text className="text-foreground">No installations loaded. Manage access on GitHub, then load again.</Text>}
        {installations[connection.id]?.map(installation => button(`Select ${installation.account.login} (${installation.id})`, { operation: 'selectInstallation', id: connection.id, installationId: installation.id }))}
        <Text className="text-foreground">Selected scope: {connection.installation?.account || 'none'}</Text>
        {connection.installation && button('Allow this app to read Git-backed reviews', { operation: 'grantOrigin', id: connection.id, origin: new URL(reviewPrincipal).origin, subpath: '/reviews/' })}
        {button(connection.authType === 'pat' ? 'Verify PAT' : 'Refresh credentials', { operation: connection.authType === 'pat' ? 'verifyPat' : 'refresh', id: connection.id })}
      </>}
      {connection.hostedGrants.map(grant => button(`Revoke ${grant.origin}${grant.subpath}`, { operation: 'revokeOrigin', id: connection.id, ...grant }))}
      {button('Disconnect', { operation: 'disconnect', id: connection.id })}
      {button('Remove connection', { operation: 'remove', id: connection.id })}
    </View>)}
    <Pressable accessibilityRole="button" onPress={() => { void Linking.openURL('https://github.com/settings/installations').catch(() => setError('Could not open GitHub settings.')); }}><Text className="text-foreground">Manage GitHub installations</Text></Pressable>
    <Text className="text-muted-foreground">Disconnect clears local credentials and grants, not GitHub authorization. Revoke on GitHub if needed. Replace expired or revoked PATs deliberately. Return to the review and Retry; its exact pins are retained. Diagnostics export is not wired in this v3 reader.</Text>
  </View>;
}
