import { useRouter } from 'expo-router';
import { Pressable, Text, View } from 'react-native';
import { useConversations } from './provider';

export function ChatNavigation({ onNavigate }: { onNavigate?: () => void }) {
  'use no memo'; // Controller mutations are signaled by its external-store version.
  const controller = useConversations(true);
  const router = useRouter();

  const navigate = () => { router.replace(controller.route()); onNavigate?.(); };

  return <View className="gap-2 p-4">
    <Pressable accessibilityRole="button" accessibilityLabel="New chat" onPress={() => { controller.create(); navigate(); }}><Text className="text-foreground">New chat</Text></Pressable>
    <Pressable accessibilityRole="button" onPress={() => { void controller.refreshCatalog(); }}><Text className="text-muted-foreground">Refresh chats</Text></Pressable>
    <Pressable accessibilityRole="button" onPress={() => { router.push({ pathname: '/chats', params: controller.route().params }); onNavigate?.(); }}><Text className="text-foreground">All chats</Text></Pressable>
    <Pressable accessibilityRole="button" onPress={() => { router.push('/review-pilot'); onNavigate?.(); }}><Text className="text-foreground">Review canvas pilot</Text></Pressable>
    <Text className="text-muted-foreground">{controller.status}</Text>
    {controller.catalog.map(chat => <Pressable key={chat.sessionId} accessibilityRole="button" accessibilityLabel={`Open chat ${chat.label}`} onPress={() => { void controller.open(chat); navigate(); }} className={controller.selected === chat.sessionId ? 'rounded-lg bg-accent p-2' : 'p-2'}><Text numberOfLines={1} className="text-foreground">{chat.label || 'Untitled chat'}</Text></Pressable>)}
    {controller.hasOlderChats() && <Pressable accessibilityRole="button" onPress={() => controller.loadOlderChats()}><Text className="text-foreground">Load older chats</Text></Pressable>}
  </View>;
}
