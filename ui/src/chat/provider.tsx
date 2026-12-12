import { createContext, use, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { ConversationController } from './controller';
import { initialWorkspace, selectWorkspace, loadRuntime, onBackground, persistence } from './platform';
const Context = createContext<ConversationController | null>(null);
export function ConversationProvider({ children }: { children: ReactNode }) {
  const [controller] = useState(() => new ConversationController(persistence, selectWorkspace));
  useEffect(() => {
    let active = true;
    void loadRuntime().then(runtime => { if (active) void controller.start(runtime, initialWorkspace()); }).catch(error => { if (active) controller.fail(error); });
    const removeBackground = onBackground(() => controller.flush());
    const interval = setInterval(() => { void controller.refreshConnections().catch(error => controller.fail(error)); }, 15000);
    return () => { active = false; removeBackground(); clearInterval(interval); controller.dispose(); };
  }, [controller]);
  return <Context value={controller}>{children}</Context>;
}
export function useConversations(navigation = false) {
  const controller = use(Context);
  if (!controller) throw Error('ConversationProvider required');
  useSyncExternalStore(navigation ? controller.subscribeNavigation : controller.subscribe, navigation ? controller.getNavigationVersion : controller.getVersion, controller.getVersion);
  return controller;
}
