import type { ConversationController } from './controller.ts';
import type { Runtime, Workspace } from './contracts.ts';

/** The provider's lifecycle wiring, shared with integration tests (no React mocks). */
export function mountConversation(controller: ConversationController, platform: {
  loadRuntime(): Promise<Runtime>;
  initialWorkspace(): Workspace | undefined;
  onBackground(flush: () => void, resume: () => void): () => void;
}, pollMs = 15000) {
  let mounted = true, foreground = true, epoch = 0;

  const refresh = async (catalog = false) => {
    if (!mounted || !foreground) return;

    const generation = epoch;

    try { if (catalog && !controller.storage && controller.runtime) await controller.start(controller.runtime, platform.initialWorkspace()); else await controller.refreshConnections();

      if (mounted && foreground && generation === epoch && catalog) await controller.refreshCatalog(); }
    catch (error) { if (mounted && foreground && generation === epoch) controller.fail(error); }
  };

  const remove = platform.onBackground(() => { foreground = false; epoch++; controller.suspend(); }, () => { foreground = true; epoch++; controller.resume(); void refresh(true); });

  void platform.loadRuntime().then(runtime => { if (mounted) return controller.start(runtime, platform.initialWorkspace()); }).catch(error => { if (mounted && foreground) controller.fail(error); });
  const interval = setInterval(() => { void refresh(); }, pollMs);

  return () => { mounted = false; remove(); clearInterval(interval); controller.dispose(); };
}
