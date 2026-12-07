import { useSession } from '@/pi/context';
import { Button, FlatList, Pressable, Text, View } from 'react-native';
import { useRouter, Link } from 'expo-router';
export default function ChatsScreen() {
 const session = useSession(), router = useRouter();
 return <View className="flex-1 bg-background p-4"><Link href="/connections">Connections</Link>
 <Button title="Refresh conversations" onPress={() => void session.history()} />
 <Button title="New conversation" onPress={() => { if (session.fresh()) router.navigate('/'); }} />
 {session.error && <Text accessibilityRole="alert">{session.error}</Text>}
 <FlatList data={session.catalog} keyExtractor={row => row.sessionId} ListEmptyComponent={<Text className="text-foreground">No conversations loaded. Select storage and refresh.</Text>}
 renderItem={({ item }) => <Pressable className="py-4" onPress={() => { void session.open(item).then(accepted => { if (accepted) router.navigate('/'); }); }}><Text className="text-foreground">{item.label}</Text><Text className="text-muted-foreground">{item.updatedAt} · {item.workspace?.workspace}</Text></Pressable>} /></View>;
}
