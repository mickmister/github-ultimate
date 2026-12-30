import { useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { NativeProfiles } from '../../components/native-profiles';
import { GitHubSettings } from '../../reviews/github-settings';

export default function Connections() {
  const [github, setGithub] = useState(false);

  return <View className="flex-1 bg-background">
    <View className="flex-row p-3 gap-4">
      <Pressable accessibilityRole="button" onPress={() => setGithub(false)}><Text className="text-foreground">Inference and S3</Text></Pressable>
      <Pressable accessibilityRole="button" onPress={() => setGithub(true)}><Text className="text-foreground">GitHub App and PAT</Text></Pressable>
    </View>
    {github ? <ScrollView keyboardShouldPersistTaps="handled"><GitHubSettings /></ScrollView> : <NativeProfiles />}
  </View>;
}
