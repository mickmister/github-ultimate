import { useSession } from '@/pi/context';
import { ScrollView, Button, Text } from 'react-native';
import { ConnectionSettings } from '@/pi/settings';
export default function ConnectionsScreen() {
 const session = useSession();
 return <ScrollView contentInsetAdjustmentBehavior="automatic" className="bg-background" contentContainerStyle={{ padding: 20, gap: 12 }} keyboardShouldPersistTaps="handled">
 <Text className="text-foreground">Connections</Text><Button title="Reload saved connections" onPress={() => void session.refresh()} />
 {session.error && <Text accessibilityRole="alert" className="text-foreground">{session.error}</Text>}
 <Text className="text-foreground">Inference model</Text>{session.inference.map(item => <Button key={item.id} title={`${item.id === session.modelId ? '✓ ' : ''}${item.name} · ${item.model} ${item.authStatus ?? ''}`} onPress={() => session.select('model', item.id)} />)}
 <Text className="text-foreground">Conversation storage</Text>{session.storage.map(item => <Button key={item.id} title={`${item.id === session.storageId ? '✓ ' : ''}${item.name} · ${item.bucket}/${item.prefix}`} onPress={() => session.select('storage', item.id)} />)}
 <ConnectionSettings />
 </ScrollView>;
}
