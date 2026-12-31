import { useEffect, useState } from 'react';
import { Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { nativeServices } from '../chat/native-services';
import { useConversations } from '../chat/provider';
import type { PublicS3Connection } from '../../../src/s3-protocol';

export function NativeProfiles() {
  const controller = useConversations();
  const [kind, setKind] = useState<'inference' | 's3'>('inference');
  const [id, setId] = useState('');
  const [fields, setFields] = useState<Record<string, string>>({ region: 'us-east-1', prefix: '', addressing: 'path' });
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [inference, setInference] = useState<Awaited<ReturnType<typeof nativeServices.inference.nativeDetails>>>([]);
  const [storage, setStorage] = useState<PublicS3Connection[]>([]);

  const refresh = async () => { setInference(await nativeServices.inference.nativeDetails()); setStorage(await nativeServices.s3.handle({ operation: 'list' }) as PublicS3Connection[]); };

  useEffect(() => { let active = true;

    void Promise.all([nativeServices.inference.nativeDetails(), nativeServices.s3.handle({ operation: 'list' })]).then(([profiles, stores]) => { if (active) { setInference(profiles); setStorage(stores as PublicS3Connection[]); } }, () => { if (active) setError('Unlock the device to load profiles.'); });

    return () => { active = false; }; }, []);

  const clear = () => { setId(''); setFields({ region: 'us-east-1', prefix: '', addressing: 'path' }); };

  const action = async (work: () => Promise<unknown>) => {
    if (busy) return;

    setBusy(true); setError(''); controller.stop();

    try { await work(); clear(); await refresh(); await controller.refreshConnections(); }
    catch { setError('Profile could not be saved. Check required fields, HTTPS endpoint and unlock the device.'); }
    finally { setBusy(false); }
  };

  const save = () => action(async () => {
    if (kind === 'inference') {
      const headers: unknown = JSON.parse(fields.headers || '[]');

      await nativeServices.inference.handle({ operation: id ? 'update' : 'add', ...(id ? { id } : {}), name: fields.name, url: fields.endpoint, model: fields.model, headers, imageInput: fields.imageInput === 'true' });
    } else {
      await nativeServices.s3.handle({ operation: id ? 'update' : 'add', ...(id ? { id } : {}), name: fields.name, endpoint: fields.endpoint, bucket: fields.bucket, prefix: fields.prefix || '', region: fields.region, addressing: fields.addressing, accessKeyId: fields.accessKeyId || undefined, secretAccessKey: fields.secretAccessKey || undefined, sessionToken: fields.sessionToken || undefined, allowRead: fields.allowRead !== 'false', allowUpload: fields.allowUpload !== 'false', allowOverwrite: fields.allowOverwrite === 'true' });
    }
  });
  const names = kind === 'inference' ? ['name', 'endpoint', 'model', 'headers', 'imageInput'] : ['name', 'endpoint', 'bucket', 'prefix', 'region', 'addressing', 'accessKeyId', 'secretAccessKey', 'sessionToken'];

  return <ScrollView className="flex-1 bg-background p-4" keyboardShouldPersistTaps="handled" contentInsetAdjustmentBehavior="automatic">
    <Text className="text-foreground text-xl">Native connection profiles</Text>
    <Text className="text-muted-foreground">Set up this v3 app deliberately. Old app credentials are not imported. Keys stay in this device’s secure storage. Foreground chat has no workflow tools.</Text>
    <View className="flex-row gap-4 py-3">{(['inference', 's3'] as const).map(value => <Pressable key={value} accessibilityRole="button" onPress={() => { setKind(value); clear(); }}><Text className="text-foreground">{kind === value ? '✓ ' : ''}{value === 's3' ? 'S3 storage' : 'Inference'}</Text></Pressable>)}</View>
    {(kind === 'inference' ? inference : storage).map(profile => <View key={profile.id} className="py-2 gap-2">
      <Text className="text-foreground">{profile.name}{'model' in profile ? ` · ${profile.model}` : ''}</Text>
      <View className="flex-row gap-4"><Pressable accessibilityRole="button" disabled={busy} onPress={() => {
        setId(profile.id);

        if ('model' in profile) setFields({ name: profile.name, endpoint: profile.endpoint, model: profile.model, headers: '[]', imageInput: String(profile.imageInput === true) });
        else setFields({ name: profile.name, endpoint: profile.endpoint, bucket: profile.bucket, prefix: profile.prefix, region: profile.region, addressing: profile.addressing, allowRead: String(profile.allowRead), allowUpload: String(profile.allowUpload), allowOverwrite: String(profile.allowOverwrite) });
      }}><Text className="text-foreground">Edit {profile.name}</Text></Pressable>
      <Pressable accessibilityRole="button" disabled={busy} onPress={() => { void action(() => nativeServices[kind].handle({ operation: 'remove', id: profile.id })); }}><Text className="text-foreground">Remove {profile.name}</Text></Pressable></View>
    </View>)}
    <Text className="text-foreground">{id ? 'Edit profile' : 'Add profile'}</Text>
    {kind === 'inference' && <Text className="text-muted-foreground">Full completions URL. Headers: JSON array of name/value objects, e.g. Authorization. Editing replaces all headers; re-enter secrets. imageInput: true only for verified image-capable models; otherwise false.</Text>}
    {kind === 's3' && <Text className="text-muted-foreground">Addressing: path or virtual. Blank keys on edit retain existing keys. Chat checkpoints need reads/uploads only. Mutable board heads additionally require deliberate overwrite permission; use a separate board profile.</Text>}
    {kind === 's3' && <View className="gap-2 py-2">{(['allowRead', 'allowUpload', 'allowOverwrite'] as const).map(permission => {
      const enabled = permission === 'allowOverwrite' ? fields[permission] === 'true' : fields[permission] !== 'false';

      return <Pressable key={permission} accessibilityRole="checkbox" accessibilityState={{ checked: enabled }} onPress={() => setFields(old => ({ ...old, [permission]: String(!enabled) }))}><Text className="text-foreground">{enabled ? '☑' : '☐'} {permission === 'allowOverwrite' ? 'Allow mutable board heads (overwrite existing objects)' : permission === 'allowRead' ? 'Allow reads' : 'Allow uploads / new checkpoints'}</Text></Pressable>;
    })}</View>}
    {names.map(name => <View key={name} className="py-1"><Text className="text-foreground">{name}</Text><TextInput accessibilityLabel={name} value={fields[name] || ''} onChangeText={value => setFields(old => ({ ...old, [name]: value }))} autoCapitalize="none" autoCorrect={false} secureTextEntry={['headers', 'accessKeyId', 'secretAccessKey', 'sessionToken'].includes(name)} className="text-foreground border border-border rounded p-3" /></View>)}
    {!!error && <Text accessibilityRole="alert" className="text-foreground">{error}</Text>}
    <Pressable accessibilityRole="button" disabled={busy} onPress={() => { void save(); }} className="py-4"><Text className="text-foreground">{busy ? 'Saving…' : 'Save profile'}</Text></Pressable>
    <Pressable accessibilityRole="button" onPress={clear} className="py-4"><Text className="text-foreground">Cancel edit / clear secrets</Text></Pressable>
  </ScrollView>;
}
