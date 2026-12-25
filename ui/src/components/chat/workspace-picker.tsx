import { Pressable, Text, View } from 'react-native';
import { sameWorkspace } from '@/chat/controller';
import type { WorkspacePickerProps } from './workspace-picker.types';

export function WorkspacePicker({ workspaces, selected, onSelect }: WorkspacePickerProps) {
  return <View accessibilityLabel="Authorized workspaces">
    <View className="flex-row gap-2 border-b border-border p-2"><Text className="flex-1 text-muted-foreground">Workspace</Text><Text className="flex-1 text-muted-foreground">Workspace store</Text></View>
    {workspaces.map(workspace => <Pressable key={JSON.stringify(workspace)} accessibilityRole="button"
      accessibilityLabel={`Select workspace ${workspace.workspace} in ${workspace.repository}`}
      accessibilityState={{ selected: sameWorkspace(workspace, selected) }} onPress={() => onSelect(workspace)}
      className={`min-h-11 flex-row gap-2 border-b border-border p-2 ${sameWorkspace(workspace, selected) ? 'bg-accent' : 'bg-card'}`}>
      <Text className="flex-1 text-foreground">{workspace.workspace}</Text><Text className="flex-1 text-foreground">{workspace.repository}</Text>
    </Pressable>)}
  </View>;
}
