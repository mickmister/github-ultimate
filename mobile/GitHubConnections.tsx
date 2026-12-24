import React from 'react';
import { Linking, StyleSheet } from 'react-native';
import { Button, Text, TextInput, View } from './Theme';
import type { Installation, Repository } from '../src/connections';
import type { MobileGrant } from '../src/mobile-protocol';
import { ConnectionDiagnostics } from './ConnectionDiagnostics';
import { useGitHubConnections } from './GitHubConnections.hooks';

export default function GitHubConnections({ grant }: { grant?: MobileGrant }) {
  const { connections, name, setName, appId, setAppId, clientId, setClientId, pat, setPat, installations, setInstallations, repositories, setRepositories, busy, error, setError, setupHelp, setSetupHelp, action } = useGitHubConnections();

  return <View style={styles.section}>
    <Text accessibilityRole="header">GitHub connections</Text>
    <TextInput accessibilityLabel="Connection name" placeholder="Connection name" value={name} onChangeText={setName} style={styles.input} />
    <TextInput accessibilityLabel="Agent personal access token" placeholder="Agent personal access token" secureTextEntry autoCapitalize="none" autoCorrect={false} autoComplete="off" value={pat} onChangeText={setPat} style={styles.input} />
    <Button title="Add agent PAT connection" disabled={busy || !name.trim() || !/^(github_pat_|ghp_)/.test(pat.trim())} onPress={action({ operation: 'addPat', name: name.trim(), token: pat.trim() }, () => { setName(''); setPat(''); })} />
    <Text>A personal access token (PAT) stays in native secure storage. Select the storage and source repositories in GitHub. Use Contents read/write for responses and Actions read/write for workflow delivery. Writes use the token account’s identity. If the token expires or is revoked, add a replacement connection.</Text>
    <Text accessibilityRole="header">GitHub App device sign-in</Text>
    <TextInput accessibilityLabel="GitHub App ID" placeholder="GitHub App ID" keyboardType="number-pad" value={appId} onChangeText={setAppId} style={styles.input} />
    <TextInput accessibilityLabel="GitHub App client ID" placeholder="GitHub App client ID" autoCapitalize="none" autoCorrect={false} value={clientId} onChangeText={setClientId} style={styles.input} />
    <Button title="Add GitHub connection" disabled={busy || !name.trim() || !/^\d+$/.test(appId) || !clientId.trim()} onPress={action({ operation: 'add', name: name.trim(), appId: Number(appId), clientId: clientId.trim() }, () => { setName(''); setAppId(''); setClientId(''); })} />
    <Button title={setupHelp ? 'Hide App setup help' : 'App setup help'} onPress={() => setSetupHelp(value => !value)} />
    {setupHelp && <Text>The App must enable device flow and expiring user tokens, and be installed on the repositories you use. Reading needs Contents read; saving drafts and responses needs Contents read and write. Workflow delivery needs Actions write on the trusted source repository. No App private key or client secret is needed. Tokens and device codes stay in native secure storage. Each connection needs a separate deployment grant.</Text>}
    <Button title="Manage GitHub installations" onPress={() => { void Linking.openURL('https://github.com/settings/installations').catch(() => setError('Could not open the system browser.')); }} />
    {error ? <Text accessibilityRole="alert">{error}</Text> : null}
    {connections.length === 0 && <Text>No GitHub connections yet.</Text>}
    {connections.map(connection => <View key={connection.id} style={styles.connection}>
      <Text accessibilityRole="header">{connection.name} · {connection.authType === 'pat' ? 'Agent PAT' : `App ${connection.appId}`}</Text>
       <Text>{connection.connected ? `Signed in${connection.user ? ` as ${connection.user.login}` : ''}` : 'Not signed in'}</Text>
       {connection.authType !== 'pat' && <Text selectable>Client ID: {connection.clientId}</Text>}
       <ConnectionDiagnostics target={{ kind: 'github', connection }} grant={grant} />
      {!connection.connected && connection.authType !== 'pat' && <Button title="Start GitHub sign-in" disabled={busy} onPress={action({ operation: 'start', id: connection.id })} />}
      {connection.pending && <>
        <Text selectable>GitHub code: {connection.pending.userCode}</Text>
        <Text>Expires {new Date(connection.pending.expiresAt).toLocaleTimeString()}. Waiting while Alohak is in the foreground.</Text>
        <Button title="Open GitHub verification" onPress={() => { void Linking.openURL('https://github.com/login/device').catch(() => setError('Could not open the system browser.')); }} />
        <Button title="Check sign-in" disabled={busy} onPress={action({ operation: 'poll', id: connection.id })} />
      </>}
      {connection.connected && <>
        {connection.authType !== 'pat' && <Button title="Load installations" disabled={busy} onPress={action({ operation: 'installations', id: connection.id }, value => setInstallations(current => ({ ...current, [connection.id]: value as Installation[] })))} />}
        {connection.authType !== 'pat' && installations[connection.id]?.length === 0 && <Text>No installations found for this App and user. Install it on GitHub, then load again.</Text>}
        {installations[connection.id]?.map(installation => <Button key={installation.id} title={`Use ${installation.account.login} (${installation.id})`} disabled={busy} onPress={action({ operation: 'selectInstallation', id: connection.id, installationId: installation.id }, () => setRepositories(current => ({ ...current, [connection.id]: [] })))} />)}
        <Text>{connection.authType === 'pat' ? 'PAT account' : 'Selected installation'}: {connection.installation?.account ?? 'none'}</Text>
        {connection.installation && <>
          <Button title="List repositories" disabled={busy} onPress={action({ operation: 'repositories', id: connection.id }, value => setRepositories(current => ({ ...current, [connection.id]: value as Repository[] })))} />
          {repositories[connection.id] && <Text>{repositories[connection.id].length} repositories: {repositories[connection.id].slice(0, 20).map(repo => repo.full_name).join(', ')}</Text>}
           {grant && <><Text>Approve current deployment: {grant.origin}{grant.subpath}. This allows repository reads and review draft/submission operations through this connection, within its GitHub permissions.</Text><Button title="Grant this deployment GitHub access" disabled={busy} onPress={action({ operation: 'grantOrigin', id: connection.id, ...grant })} /></>}
        </>}
        <Button title={connection.authType === 'pat' ? 'Check PAT' : 'Refresh credentials'} disabled={busy} onPress={action({ operation: connection.authType === 'pat' ? 'verifyPat' : 'refresh', id: connection.id })} />
        {connection.expiresAt && <Text>Access token expires {new Date(connection.expiresAt).toLocaleString()}</Text>}
      </>}
      {connection.hostedGrants.map(approved => <View key={approved.origin + approved.subpath}><Text>{approved.origin}{approved.subpath}</Text><Button title="Revoke GitHub deployment access" disabled={busy} onPress={action({ operation: 'revokeOrigin', id: connection.id, ...approved })} /></View>)}
      <Button title="Disconnect GitHub connection" disabled={busy} onPress={action({ operation: 'disconnect', id: connection.id }, () => { setInstallations(current => ({ ...current, [connection.id]: [] })); setRepositories(current => ({ ...current, [connection.id]: [] })); })} />
      <Button title="Remove GitHub connection" disabled={busy} onPress={action({ operation: 'remove', id: connection.id })} />
    </View>)}
    <Text>Disconnect removes credentials and grants from this device; GitHub authorization remains. Revoke it in GitHub settings if needed; other connections may share it. Reload the hosted page after granting access.</Text>
  </View>;
}

const styles = StyleSheet.create({ section: { paddingVertical: 12, gap: 8 }, connection: { borderWidth: 1, padding: 8, gap: 8 }, input: { borderWidth: 1, padding: 10 } });
