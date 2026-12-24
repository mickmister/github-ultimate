import { ChatNavigation } from '@/chat/navigation';
import { Pressable, ScrollView, Text, View } from 'react-native';

export function Sidebar({ isOpen, onToggle, isCollapsed, onCollapse }: { isOpen: boolean; onToggle: () => void; isCollapsed: boolean; onCollapse: () => void }) {
  return <>
    {isOpen && <Pressable accessibilityRole="button" accessibilityLabel="Close sidebar" onPress={onToggle} className="fixed inset-0 z-40 bg-black/30 md:hidden" />}
    <View className={`fixed left-0 top-0 z-50 h-dvh bg-sidebar md:relative md:z-auto ${isOpen ? 'translate-x-0' : '-translate-x-full md:translate-x-0'}`} style={{ width: isCollapsed ? 48 : 280 }}>
      <Pressable accessibilityRole="button" accessibilityLabel={isCollapsed ? 'Expand sidebar' : 'Collapse sidebar'} onPress={onCollapse} className="p-3"><Text className="text-foreground">☰</Text></Pressable>
      {!isCollapsed && <ScrollView><ChatNavigation onNavigate={() => { if (isOpen) onToggle(); }} /></ScrollView>}
    </View>
  </>;
}

export function SidebarToggle({ onPress }: { onPress: () => void }) {
  return <Pressable accessibilityRole="button" accessibilityLabel="Open sidebar" onPress={onPress} className="p-2"><Text className="text-foreground">☰</Text></Pressable>;
}
