import { StyleSheet } from 'react-native';
import { Button, Text, TextInput, View, Switch } from './Theme';
import type { MobileGrant } from '../src/mobile-protocol';
import type { PiConnectionsModel } from './PiConnections.hooks';
import { ConnectionDiagnostics } from './ConnectionDiagnostics';

export function PiConnectionsView({ model: m, grant }: { model: PiConnectionsModel; grant?: MobileGrant }) {
  const field = (label: string, value: string, onChangeText: (text: string) => void, secret = false) => <TextInput accessibilityLabel={label} placeholder={label} value={value} onChangeText={onChangeText} secureTextEntry={secret} editable={!m.busy} autoCapitalize="none" autoCorrect={false} style={styles.input} />;

  return <View style={styles.section}><Text accessibilityRole="header">Pi connections</Text><Text>Credentials stay in native secure storage. Grant each connection to the configured deployment.</Text>
    {m.error ? <Text accessibilityRole="alert">{m.error}</Text> : null}
    <Text accessibilityRole="header">Mobile diagnostics</Text>
    <View><Text>Collect and upload API diagnostics</Text><Switch accessibilityLabel="Collect and upload API diagnostics" value={m.telemetry.enabled} disabled={m.busy} onValueChange={value => void m.setDiagnosticsEnabled(value)} /></View>
    <Text>On by default. This device remembers your choice. Includes GitHub API requests.</Text>
    <Text>Parquet destination: {m.telemetry.destination?.name ?? 'Waiting for an upload-enabled S3 connection without overwrite permission'} · {m.telemetry.state}</Text>
    <Text>{m.telemetry.buffered} buffered spans · {m.telemetry.dropped} dropped. Performance metadata only; no prompts, response text, credentials or URLs.</Text>
    {m.telemetry.key && <Text selectable>Last export: {m.telemetry.key}</Text>}
    <Button title="Upload mobile diagnostics now" disabled={m.busy || !m.telemetry.enabled || !m.telemetry.destination || m.telemetry.state === 'uploading'} onPress={() => void m.flushDiagnostics()} />
    <Text accessibilityRole="header">Inference</Text>
    {field('Inference connection name', m.name, m.setName)}{field('Inference URL', m.url, m.setURL)}{field('Inference model', m.model, m.setModel)}{field('Inference headers JSON', m.headers, m.setHeaders, true)}
    <Button title="Save inference connection" disabled={m.busy} onPress={() => void m.addInference()} />
    {m.inference.map(item => <View key={item.id}><Text>{item.name} · {item.model}</Text><Text selectable>Endpoint: {item.endpoint}</Text><Text>Configured headers: {item.headerNames.join(', ') || 'none'} (values hidden)</Text>
      {item.hostedGrants.map(pair => <Text key={pair.origin + pair.subpath} selectable>Granted: {pair.origin}{pair.subpath}</Text>)}
      <ConnectionDiagnostics target={{ kind: 'inference', connection: item }} grant={grant} />
      <Button title={`Grant inference: ${item.name}`} disabled={m.busy || !grant} onPress={() => void m.permission('inference', item.id, 'grantOrigin')} /><Button title={`Revoke inference: ${item.name}`} disabled={m.busy || !grant} onPress={() => void m.permission('inference', item.id, 'revokeOrigin')} /><Button title={`Remove inference: ${item.name}`} disabled={m.busy} onPress={() => void m.remove('inference', item.id)} /></View>)}
    <Text accessibilityRole="header">S3 chat storage</Text>
    {field('S3 connection name', m.storageName, m.setStorageName)}{field('S3 endpoint', m.endpoint, m.setEndpoint)}{field('S3 bucket', m.bucket, m.setBucket)}{field('S3 prefix', m.prefix, m.setPrefix)}{field('S3 region', m.region, m.setRegion)}
    <View><Text>Virtual-hosted bucket addressing</Text><Switch accessibilityLabel="Virtual-hosted bucket addressing" value={m.virtualAddressing} onValueChange={m.setVirtualAddressing} disabled={m.busy} /></View>
    {field('S3 access key', m.accessKeyId, m.setAccessKeyId, true)}{field('S3 secret key', m.secretAccessKey, m.setSecretAccessKey, true)}{field('S3 session token (optional)', m.sessionToken, m.setSessionToken, true)}
    {m.editingStorage && <Text>Editing {m.editingStorage.name}. Leave credential fields blank to keep saved credentials.</Text>}
    <Button title={m.editingStorage ? 'Save S3 changes' : 'Save S3 connection'} disabled={m.busy} onPress={() => void m.addStorage()} />
    {m.editingStorage && <Button title="Cancel S3 edit" disabled={m.busy} onPress={m.cancelStorageEdit} />}
    {m.storage.map(item => <View key={item.id} style={styles.card}>
      <Text accessibilityRole="header">{item.name}</Text><Text selectable>Endpoint: {item.endpoint}</Text><Text selectable>Bucket: {item.bucket} · Prefix: {item.prefix || '(bucket root)'}</Text><Text>Region: {item.region} · Addressing: {item.addressing === 'path' ? 'path-style' : 'virtual-hosted'}</Text>
      <Text>Reads: {item.allowRead ? 'enabled' : 'disabled'} · Uploads: {item.allowUpload ? 'enabled' : 'disabled'} · Overwrites: {item.allowOverwrite ? 'enabled' : 'disabled'}</Text>
      {item.hostedGrants.map(pair => <Text key={pair.origin + pair.subpath} selectable>Granted: {pair.origin}{pair.subpath}</Text>)}
      <ConnectionDiagnostics target={{ kind: 's3', connection: item }} grant={grant} />
      <Button title={m.telemetry.destination?.id === item.id ? 'Mobile diagnostics destination' : `Use for mobile diagnostics: ${item.name}`} disabled={m.busy || !item.allowUpload || item.allowOverwrite || m.telemetry.destination?.id === item.id} onPress={() => void m.diagnosticsStorage(item)} />
      <Button title={`Edit S3 connection: ${item.name}`} disabled={m.busy} onPress={() => m.editStorage(item)} />
      <Button title={`Grant S3 reads and saves: ${item.name}`} disabled={m.busy || !grant} onPress={() => void m.permission('s3', item.id, 'grantOrigin')} /><Button title={`Revoke S3: ${item.name}`} disabled={m.busy || !grant} onPress={() => void m.permission('s3', item.id, 'revokeOrigin')} /><Button title={`Remove S3: ${item.name}`} disabled={m.busy} onPress={() => void m.remove('s3', item.id)} />
    </View>)}
  </View>;
}

const styles = StyleSheet.create({ section: { gap: 12 }, card: { gap: 8, borderWidth: 1, padding: 12 }, input: { borderWidth: 1, padding: 12, fontSize: 16 } });
