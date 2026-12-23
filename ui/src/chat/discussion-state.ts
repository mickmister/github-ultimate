import { compositeDraft, editCompositeDraft, type CompositeDraft, type ContextReference, type DiscussionDestination } from './composite-draft.ts';
import type { ConversationController } from './controller.ts';
/** Reusable host-owned composer. No WebView runtime/handle or selection authority.
 * Selection is prospective; only add/edit/destination/send explicitly change it.
 */
export class DiscussionState {
  draft: CompositeDraft;
  private submissions = new Set<string>();
  private destinationKey(destination = this.draft.destination) { return destination.kind === 'new' ? `new:${destination.creationId}` : `${destination.scope}:${destination.sessionId}`; }
  get pending() { return this.submissions.has(this.destinationKey()); }
  error?: string;
  failed?: CompositeDraft;
  private creations = new Map<string, { scope: string; sessionId: string }>();
  private listeners = new Set<() => void>();
  private version = 0;
  private controller: ConversationController;
  constructor(controller: ConversationController, destination: DiscussionDestination) { this.controller = controller; this.draft = compositeDraft('', [], destination); }
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  getVersion = () => this.version;
  private emit() { this.version++; for (const listener of this.listeners) listener(); }
  edit(edit: Partial<Pick<CompositeDraft, 'text' | 'contexts' | 'destination'>>) { this.draft = editCompositeDraft(this.draft, edit); this.emit(); }
  add(context: ContextReference) { this.edit({ contexts: [...this.draft.contexts, context] }); }
  /** Retain the new destination once, even if submission fails before model work. */
  async send(): Promise<boolean> {
    if (this.pending) return false;
    const captured = compositeDraft(this.draft.text, this.draft.contexts, this.draft.destination, this.draft.revision);
    if (!captured.text.trim() || !captured.contexts.length) { this.error = 'Add context and a comment before Send.'; this.emit(); return false; }
    const scope = this.controller.scope;
    let destination: { scope: string; sessionId: string } | undefined;
    if (captured.destination.kind === 'existing') destination = captured.destination;
    else {
      destination = this.creations.get(captured.destination.creationId);
      if (!destination) {
        const sessionId = this.controller.createSession();
        if (sessionId) { destination = { scope, sessionId }; this.creations.set(captured.destination.creationId, destination); }
      }
    }
    if (!destination || destination.scope !== scope) { this.error = 'Destination scope changed. Choose an explicit current destination.'; this.emit(); return false; }
    const submissionKey = this.destinationKey(captured.destination);
    this.submissions.add(submissionKey); this.error = undefined; this.emit();
    try {
      const success = await this.controller.submitDiscussion(destination.sessionId, captured.text, captured.contexts, scope);
      if (scope !== this.controller.scope) return false;
      if (!success) { this.failed = captured; this.error = 'Discussion was not completed. Captured draft retained; inspect the conversation before retrying.'; return false; }
      if (this.draft.revision === captured.revision) this.draft = editCompositeDraft(this.draft, { text: '', contexts: [] });
      return true;
    } finally { this.submissions.delete(submissionKey); this.emit(); }
  }
}
