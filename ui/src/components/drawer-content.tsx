import { ChatNavigation } from '@/chat/navigation';
import { SafeAreaView } from '@/components/tw';
import type { Href } from 'expo-router';
import React, { createContext, use, useCallback, useState } from 'react';
import { ScrollView } from 'react-native';

type DrawerContextValue = { isOpen: boolean; openDrawer: () => void; closeDrawer: () => void };
const DrawerContext = createContext<DrawerContextValue | null>(null);

export function DrawerProvider({ children }: { children: React.ReactNode }) {
  const [isOpen, setIsOpen] = useState(false);
  const openDrawer = useCallback(() => setIsOpen(true), []);
  const closeDrawer = useCallback(() => setIsOpen(false), []);

  return <DrawerContext value={{ isOpen, openDrawer, closeDrawer }}>{children}</DrawerContext>;
}

export function useDrawer() {
  const context = use(DrawerContext);

  if (!context) throw Error('useDrawer must be used within a DrawerProvider');

  return context;
}

export function DrawerContent(_props: { onNavigate: (path: Href) => void; onOpenModal: (path: Href) => void }) {
  return <SafeAreaView className="flex-1" edges={['top', 'bottom', 'left']}><ScrollView><ChatNavigation onNavigate={useDrawer().closeDrawer} /></ScrollView></SafeAreaView>;
}
