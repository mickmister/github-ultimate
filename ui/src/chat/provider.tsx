import { createContext, use, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { ConversationController } from './controller';
import { initialWorkspace, selectWorkspace, loadRuntime, onBackground, persistence } from './platform';
import { mountConversation } from './provider-lifecycle';

const Context = createContext<ConversationController | null>(null);

export function ConversationProvider({ children }: { children: ReactNode }) {
  const [controller] = useState(() => new ConversationController(persistence, selectWorkspace));

  useEffect(() => {
    const removeErrors = persistence.subscribeErrors?.(error => controller.cacheFailed(error));
    const unmount = mountConversation(controller, { loadRuntime, initialWorkspace, onBackground });

    return () => { removeErrors?.(); unmount(); };
  }, [controller]);

  return <Context value={controller}>{children}</Context>;
}

export function useConversations(navigation = false) {
  const controller = use(Context);

  if (!controller) throw Error('ConversationProvider required');

  useSyncExternalStore(navigation ? controller.subscribeNavigation : controller.subscribe, navigation ? controller.getNavigationVersion : controller.getVersion, controller.getVersion);

  return controller;
}
