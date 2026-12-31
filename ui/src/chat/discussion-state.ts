import { compositeDraft, editCompositeDraft, type CompositeDraft, type ContextReference, type DiscussionDestination } from './composite-draft.ts';
import type { ConversationController } from './controller.ts';
import type { BoardDocument, PortableDraft } from '../../../src/board-document.ts';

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
  links: BoardDocument['links'] = [];
  export(storage: string): Pick<BoardDocument, 'draft' | 'failed' | 'creations' | 'links'> {
    const portable = (draft: CompositeDraft): PortableDraft => ({ ...structuredClone(draft), contexts: structuredClone([...draft.contexts]), destination: draft.destination.kind === 'new' ? draft.destination : { kind: 'existing', storage, sessionId: draft.destination.sessionId } });

    return { draft: portable(this.draft), ...(this.failed ? { failed: portable(this.failed) } : {}), creations: [...this.creations].map(([creationId, value]) => ({ creationId, storage, sessionId: value.sessionId })), links: structuredClone(this.links) };
  }
  restore(value: Pick<BoardDocument, 'draft' | 'failed' | 'creations' | 'links'>, storage: string) { this.prepareRestore(value, storage)(); }
  prepareRestore(input: Pick<BoardDocument, 'draft' | 'failed' | 'creations' | 'links'>, storage: string) {
    // The production document boundary has already schema-validated the whole
    // payload. Clone every field here before converting or assigning anything.
    const value = structuredClone(input);

    if (this.submissions.size) throw Error('Stop active submissions before restoring');

    const scope = this.controller.scope, version = this.version;

    const local = (draft: PortableDraft): CompositeDraft => {
      if (draft.destination.kind === 'existing' && draft.destination.storage !== storage) throw Error('Select the original authorized chat storage first');

      return { ...structuredClone(draft), destination: draft.destination.kind === 'new' ? draft.destination : { kind: 'existing', scope: this.controller.scope, sessionId: draft.destination.sessionId } };
    };

    if (value.creations.some(item => item.storage !== storage) || value.links.some(item => item.storage !== storage)) throw Error('Saved sessions belong to different logical storage');

    const draft = local(value.draft), failed = value.failed ? local(value.failed) : undefined;
    const creations = new Map(value.creations.map(item => [item.creationId, { scope, sessionId: item.sessionId }]));
    const links = structuredClone(value.links);

    // All conversions/clones finish before the first assignment. Saved allocations
    // remain references, never authority or instructions to allocate/replay.
    return () => {
      if (scope !== this.controller.scope || version !== this.version || this.submissions.size) throw Error('Discussion changed during restoration');

      this.draft = draft; this.failed = failed; this.creations = creations;
      this.links = links; this.error = undefined; this.emit();
    };
  }
  private creations = new Map<string, { scope: string; sessionId: string }>();
  private listeners = new Set<() => void>();
  private version = 0;
  private controller: ConversationController;
  constructor(controller: ConversationController, destination: DiscussionDestination) { this.controller = controller; this.draft = compositeDraft('', [], destination); }
  subscribe = (listener: () => void) => { this.listeners.add(listener);

    return () => { this.listeners.delete(listener); }; };
  getVersion = () => this.version;
  private emit() { this.version++; for (const listener of this.listeners) listener(); }
  edit(edit: Partial<Pick<CompositeDraft, 'text' | 'contexts' | 'destination'>>) { this.draft = editCompositeDraft(this.draft, edit); this.emit(); }
  add(context: ContextReference) { this.edit({ contexts: [...this.draft.contexts, context] }); }
  /** Retain the new destination once, even if submission fails before model work. */
  async send(): Promise<boolean> {
    if (this.pending) return false;

    const captured = compositeDraft(this.draft.text, this.draft.contexts, this.draft.destination, this.draft.revision);

    if (!captured.text.trim() || !captured.contexts.length) { this.error = 'Add context and a comment before Send.'; this.emit();

      return false; }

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

    if (!destination || destination.scope !== scope) { this.error = 'Destination scope changed. Choose an explicit current destination.'; this.emit();

      return false; }

    const storage = this.controller.storage && this.controller.runtime?.storageId(this.controller.storage);

    if (storage) for (const context of captured.contexts) {
      const link = { context: structuredClone(context), storage, sessionId: destination.sessionId, reference: this.controller.entries.get(destination.sessionId)?.chat.reference || '' };

      if (!this.links.some(value => JSON.stringify(value.context) === JSON.stringify(context) && value.sessionId === link.sessionId)) this.links.push(link);
    }

    const submissionKey = this.destinationKey(captured.destination);

    this.submissions.add(submissionKey); this.error = undefined; this.emit();

    try {
      const success = await this.controller.submitDiscussion(destination.sessionId, captured.text, captured.contexts, scope);

      if (scope !== this.controller.scope) return false;

      const reference = this.controller.entries.get(destination.sessionId)?.chat.reference;

      if (reference) this.links = this.links.map(link => link.sessionId === destination.sessionId && captured.contexts.some(context => JSON.stringify(context) === JSON.stringify(link.context)) ? { ...link, reference } : link);

      if (!success) { this.failed = captured; this.error = 'Discussion was not completed. Captured draft retained; inspect the conversation before retrying.';

        return false; }

      if (this.draft.revision === captured.revision) this.draft = editCompositeDraft(this.draft, { text: '', contexts: [] });

      return true;
    } finally { this.submissions.delete(submissionKey); this.emit(); }
  }
}
