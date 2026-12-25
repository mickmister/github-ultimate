import { Link } from 'expo-router';
import { ScrollView, Text } from 'react-native';
import { useConversations } from '../chat/provider';

export default function ModelPickerSheet() {
  const controller = useConversations();

  return <ScrollView className="flex-1 bg-background p-5" contentInsetAdjustmentBehavior="automatic">
    <Text className="text-foreground">Model: {controller.inference?.model || 'No inference profile selected'}</Text>
    <Text className="text-muted-foreground">The selected connection determines the model. Pi requests medium reasoning where the provider supports it. No separate thinking override is enabled.</Text>
    <Link href="/(settings)/connections" className="text-foreground py-4">Manage connection profiles</Link>
    <Link href="/" className="text-foreground py-4">Select chat connections</Link>
  </ScrollView>;
}
