import { ConversationProvider } from '@/chat/provider';
import { ModelProvider } from "@/components/model-context";
import { DrawerProvider } from "@/components/drawer-content";
import { Sidebar, SidebarToggle } from "@/components/sidebar";
import "@/global.css";
import { Stack, usePathname } from "expo-router";
import { DarkTheme, DefaultTheme, ThemeProvider } from "expo-router/react-navigation";
import { useCSSVariable, useUniwind } from "uniwind";
import { useState } from "react";
import { Text, View } from "react-native";

export default function RootLayout() {
  // Navigation must follow UniWind's effective theme (including live changes),
  // not React Navigation's independent default light scene background.
  const { theme } = useUniwind();
  const [background, foreground, card, border] = useCSSVariable([
    '--app-background', '--app-foreground', '--app-card', '--app-border',
  ]) as string[];
  const navigationTheme = theme === 'dark' ? DarkTheme : DefaultTheme;
  const pathname = usePathname();
  const reviewCanvas = pathname === '/review-pilot' || pathname === '/review-canvas';
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);

  return (
    <ThemeProvider value={{ ...navigationTheme, colors: { ...navigationTheme.colors, background, text: foreground, card, border, primary: foreground } }}><ConversationProvider><ModelProvider models={[{ id: "runtime", label: "Connection model" }]}><DrawerProvider><View className="flex h-dvh w-full flex-row bg-sidebar">
      {!reviewCanvas && <Sidebar
        isOpen={sidebarOpen}
        onToggle={() => setSidebarOpen((v) => !v)}
        isCollapsed={sidebarCollapsed}
        onCollapse={() => setSidebarCollapsed((v) => !v)}
      />}

      {/* Main content area */}
      <View className="flex flex-1 min-w-0 flex-col">
        {/* Chat header */}
        {!reviewCanvas && <View className="flex h-14 shrink-0 flex-row items-center gap-2 bg-sidebar px-3">
          {/* Mobile sidebar toggle only — desktop uses the collapsed rail */}
          <View className="md:hidden">
            <SidebarToggle onPress={() => setSidebarOpen(true)} />
          </View>

          <Text className="text-foreground">Connected chat</Text>
          {/* Visibility / title area - right side */}
          <View className="hidden md:flex md:ml-auto md:flex-row md:items-center md:gap-2">

          </View>
        </View>}

        {/* Inset content panel */}
        <View className={reviewCanvas ? 'flex flex-1 min-h-0 flex-col overflow-hidden' : 'flex flex-1 min-h-0 flex-col overflow-hidden bg-background md:rounded-tl-xl md:border-t md:border-l md:border-border/40'}>
          <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: background } }} />
        </View>
      </View>
    </View></DrawerProvider></ModelProvider></ConversationProvider></ThemeProvider>
  );
}
