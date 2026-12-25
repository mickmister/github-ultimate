import type { Handle, Inference, Persistence, Preview, Runtime, SavedChat, Snapshot, Storage, Workspace } from './contracts.ts';

export const CACHE_KEY = 'alohak:recent:v2';
export const SELECTION_KEY = 'alohak:connections:v2';
export const LIMITS = { bytes: 256 * 1024, chats: 40, windows: 4, messages: 80, text: 4096, draft: 8192, prompt: 128 * 1024 };
const bytes = (text: string) => new TextEncoder().encode(text).length;
const short = (text: string, limit = LIMITS.text) => text.length > limit ? `${text.slice(0, limit)}\n[Preview truncated — use Reveal canonical content]` : text;

export function previews(snapshot: Snapshot, count = LIMITS.messages, full?: Set<string>): Preview[] {
  return snapshot.messages.slice(-count).map((message, index) => {
    const id = `${snapshot.sessionId}:${snapshot.messages.length - Math.min(snapshot.messages.length, count) + index}`;
    const content = typeof message.content === 'string' ? message.content : Array.isArray(message.content)
      ? message.content.slice(0, 20).map((part: { type?: string; text?: string; name?: string }) => part.type === 'text' ? (full?.has(id) ? part.text || '' : short(part.text || '')) : `[${part.type || 'attachment'}${part.name ? `: ${short(part.name, 100)}` : ''}]`).join('\n')
      : '[Non-text content — use Reveal canonical content]';

    return { id, role: message.role === 'user' ? 'user' : 'assistant', content: full?.has(id) ? (typeof message.content === 'string' ? content : JSON.stringify(message.content, null, 2)) : short((message.role === 'toolResult' ? 'Tool result\n' : '') + content) };
  });
}

type Recovery = { reason: string; reference: string; phase: string; messages: Preview[]; submission?: string; evicted?: boolean };

// Retain distinct previews oldest-to-newest, deduplicating exact role/content.
// Repeated flushes are idempotent; newer evidence wins the bounded tail.
function mergeRecovery(previous: Recovery | undefined, current: Recovery): Recovery {
  const messages = [...(previous?.messages || []), ...current.messages];
  const unique = messages.filter((m, i) => !messages.slice(i + 1).some(n => n.role === m.role && n.content === m.content));
  const evicted = previous?.evicted || current.evicted || unique.length > LIMITS.messages || !!(previous?.submission && current.submission && previous.submission !== current.submission);

  return { ...current, submission: current.submission || previous?.submission, messages: unique.slice(-LIMITS.messages).map((m, i) => ({ ...m, id: `recovery:${i}` })), evicted };
}

const recoveryReason = (reason: string, evicted?: boolean) => short(reason.replace(/\nOlder recovery evidence evicted by cache limits\./g, ''), 400) + (evicted ? '\nOlder recovery evidence evicted by cache limits.' : '');

type Entry = { chat: SavedChat; messages: Preview[]; draft: string; draftNotice?: string; draftRevision: number; stale: boolean; pending: boolean; restoring?: boolean; validation: 'unknown' | 'valid' | 'missing' | 'local'; snapshot?: Snapshot; handle?: Handle; unsubscribe?: () => void; read?: () => void; error?: string; recovery?: Recovery; submission?: string; count: number; revealed: Set<string> };
type WindowCache = { chat: SavedChat; messages: Preview[]; draft: string; draftNotice?: string; recovery?: Recovery };
type Cache = { version: 2; scope: string; selected?: string; catalog: SavedChat[]; windows: WindowCache[] };

export function decodeCache(raw: string | null, scope: string): Cache | undefined {
  try {
    if (!raw || bytes(raw) > LIMITS.bytes) return;

    const value = JSON.parse(raw) as Cache;
    const validChat = (chat: SavedChat) => chat && typeof chat.sessionId === 'string' && chat.sessionId.length <= 200 && typeof chat.reference === 'string' && chat.reference.length <= 2048 && typeof chat.label === 'string' && chat.label.length <= 300 && typeof chat.updatedAt === 'string' && typeof chat.messageCount === 'number';
    const validMessages = (messages: Preview[]) => Array.isArray(messages) && messages.length <= LIMITS.messages && messages.every(m => typeof m.id === 'string' && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.length <= LIMITS.text + 100);

    if (value.version !== 2 || value.scope !== scope || typeof value.selected !== 'string' && value.selected !== undefined || !Array.isArray(value.catalog) || value.catalog.length > LIMITS.chats || !value.catalog.every(validChat) || !Array.isArray(value.windows) || value.windows.length > LIMITS.windows) return;

    if (!value.windows.every(w => validChat(w.chat) && typeof w.draft === 'string' && w.draft.length <= LIMITS.draft && (!w.draftNotice || typeof w.draftNotice === 'string') && validMessages(w.messages) && (!w.recovery || typeof w.recovery.reason === 'string' && w.recovery.reason.length <= 500 && typeof w.recovery.reference === 'string' && typeof w.recovery.phase === 'string' && (!w.recovery.submission || typeof w.recovery.submission === 'string' && w.recovery.submission.length <= LIMITS.draft) && (w.recovery.evicted === undefined || typeof w.recovery.evicted === 'boolean') && validMessages(w.recovery.messages)))) return;

    return value;
  } catch { return; }
}

const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);
const same = (a: { id: string; revision: string }, b?: { id: string; revision: string }) => a.id === b?.id && a.revision === b.revision;

export const sameWorkspace = (a?: Workspace, b?: Workspace) => !!a && !!b && a.repository.toLowerCase() === b.repository.toLowerCase() && a.workspace === b.workspace;
export const validWorkspace = (w?: Workspace): w is Workspace => !!w && /^[\w.-]+\/[\w.-]+$/.test(w.repository) && !!w.workspace.trim() && w.workspace.length <= 200;
export class ConversationController {
  runtime?: Runtime;
  connections: { inference: Inference[]; storage: Storage[] } = { inference: [], storage: [] };
  inference?: Inference;
  storage?: Storage;
  workspace?: Workspace;
  workspaces: Workspace[] = [];
  workspaceLoading = false;
  workspaceError?: string;
  workspaceNotices: string[] = [];
  private workspaceRequest = 0;
  private resumeWorkspaceDiscovery = false;
  catalog: SavedChat[] = [];
  private allCatalog: SavedChat[] = [];
  private catalogReady = false;
  private catalogRequest = 0;
  private connectionRequest = 0;
  private suspended = false;
  private lifecycle = 0;
  suspend() { this.suspended = true; this.lifecycle++; this.connectionRequest++; this.catalogRequest++; this.resumeWorkspaceDiscovery = this.workspaceLoading; this.workspaceRequest++; this.workspaceLoading = false; for (const entry of this.entries.values()) entry.handle?.stop(); this.flush(); }
  resume() { this.suspended = false;

    if (this.resumeWorkspaceDiscovery) { this.resumeWorkspaceDiscovery = false; void this.discoverWorkspaces(); } }

  entries = new Map<string, Entry>();
  selected?: string;
  scope = '';
  status = 'Connecting to credential host…';
  error?: string;
  cacheError?: string;
  cacheFailed(error: Error) { this.cacheError = error.message; this.emit(); }
  private generation = 0;
  private listeners = new Set<() => void>();
  private navListeners = new Set<() => void>();
  private timer?: ReturnType<typeof setTimeout>;
  private renderTimer?: ReturnType<typeof setTimeout>;
  private reads = new Set<() => void>();
  private version = 0;
  private navVersion = 0;
  private persistence: Persistence;
  private setWorkspace: (workspace: Workspace) => void;
  constructor(persistence: Persistence, setWorkspace: (workspace: Workspace) => void = () => {}) { this.persistence = persistence; this.setWorkspace = setWorkspace; }
  subscribe = (listener: () => void) => { this.listeners.add(listener);

    return () => { this.listeners.delete(listener); }; };
  subscribeNavigation = (listener: () => void) => { this.navListeners.add(listener);

    return () => { this.navListeners.delete(listener); }; };
  getVersion = () => this.version;
  getNavigationVersion = () => this.navVersion;
  private emit(nav = false) { this.version++; for (const listener of this.listeners) listener();

    if (nav) { this.navVersion++; for (const listener of this.navListeners) listener(); } }
  current() { return this.selected ? this.entries.get(this.selected) : undefined; }
  route() { return { pathname: '/' as const, params: this.workspace ? { repository: this.workspace.repository, workspace: this.workspace.workspace } : {} }; }
  async discoverWorkspaces() {
    if (!this.runtime || this.suspended || this.runtime.workspaceFreeChat) return;

    const generation = this.generation, request = ++this.workspaceRequest;

    this.workspaces = []; this.workspaceNotices = []; this.workspaceError = undefined; this.workspaceLoading = true; this.emit();

    try {
      if (!this.runtime.workspaces) throw Error('Workspace discovery is unavailable in this runtime. Reload the page.');

      const result = await this.runtime.workspaces();

      if (generation !== this.generation || request !== this.workspaceRequest) return;

      this.workspaces = result.workspaces.filter(validWorkspace);
      this.workspaceNotices = result.notices || [];
    } catch (error) { if (generation === this.generation && request === this.workspaceRequest) this.workspaceError = errorText(error); }
    finally { if (generation === this.generation && request === this.workspaceRequest) { this.workspaceLoading = false; this.emit(); } }
  }
  private matchesWorkspace(workspace?: Workspace) { return sameWorkspace(workspace, this.workspace) || !!this.runtime?.workspaceFreeChat && !workspace && !this.workspace; }
  private acceptsWorkspace(workspace?: Workspace) { return validWorkspace(workspace) || !!this.runtime?.workspaceFreeChat && workspace === undefined; }
  async start(runtime: Runtime, initialWorkspace?: Workspace) {
    this.runtime = runtime;

    try {
      const request = this.connectionRequest;
      const refreshed = await this.refreshConnections();

      if (!refreshed || this.suspended || this.connectionRequest !== request + 1) return;

      let saved: { inference: Inference; storage: Storage; workspace?: Workspace } | undefined;

      try { saved = JSON.parse(this.persistence.getItem(SELECTION_KEY) || 'null'); } catch { /* setup required */ }

      const inference = this.connections.inference.find(c => saved && same(c, saved.inference));
      const storage = this.connections.storage.find(c => saved && same(c, saved.storage));
      const workspace = initialWorkspace || saved?.workspace;

      if (inference && storage && this.acceptsWorkspace(workspace)) await this.selectConnections(inference, storage, workspace);
      else { this.persistence.removeItem(CACHE_KEY); this.status = runtime.workspaceFreeChat ? 'Choose inference and chat storage.' : 'Choose connections and a workspace.'; this.emit(true); }
    } catch (error) { this.fail(error); }
  }
  fail(error: unknown) { if ((error as { lifecycleUnavailable?: boolean })?.lifecycleUnavailable) return;

    this.flush(); this.reset(); this.storage = undefined; this.inference = undefined; this.error = errorText(error); this.status = 'Runtime unavailable — no simulated responses.'; this.emit(true); }
  async refreshConnections() {
    if (!this.runtime) return;

    if (this.suspended) return;

    const generation = this.generation, request = ++this.connectionRequest;
    let connections;

    try { connections = await this.runtime.connections(); }
    catch (error) { if (this.suspended || request !== this.connectionRequest || (error as { lifecycleUnavailable?: boolean })?.lifecycleUnavailable) return;

      throw error; }

    if (this.suspended || generation !== this.generation || request !== this.connectionRequest) return;

    this.connections = connections;

    if (this.storage && (!connections.storage.some(c => same(c, this.storage)) || !connections.inference.some(c => same(c, this.inference)))) {
      this.reset(); this.storage = undefined; this.inference = undefined;
      this.persistence.removeItem(CACHE_KEY); this.persistence.removeItem(SELECTION_KEY);
      this.status = 'Connection revoked or revised. Select connections again.';
    }

    this.emit(true);

    return true;
  }
  private reset() {
    this.generation++; this.catalogRequest++; this.workspaceRequest++; this.workspaceLoading = false; this.resumeWorkspaceDiscovery = false;
    this.workspaces = []; this.workspaceNotices = []; this.workspaceError = undefined;

    if (this.timer) clearTimeout(this.timer);

    if (this.renderTimer) clearTimeout(this.renderTimer);

    this.timer = undefined; this.renderTimer = undefined; this.reads.clear();

    for (const entry of this.entries.values()) { entry.unsubscribe?.(); entry.handle?.stop(); }

    this.entries.clear(); this.catalog = []; this.allCatalog = []; this.catalogReady = false; this.selected = undefined; this.scope = ''; this.error = undefined;
  }
  async selectConnections(inference: Inference, storage: Storage, workspace?: Workspace) {
    if (!this.runtime || !this.acceptsWorkspace(workspace) || !storage.allowRead || !storage.allowUpload || !this.connections.inference.some(c => same(c, inference)) || !this.connections.storage.some(c => same(c, storage))) { this.error = 'Choose available connections and a workspace.'; this.emit();

      return false; }

    this.flush(); this.reset();
    this.inference = inference; this.storage = storage; this.workspace = workspace ? { ...workspace, repository: workspace.repository.toLowerCase() } : undefined;

    if (this.workspace) this.setWorkspace(this.workspace);

    this.scope = JSON.stringify([storage.id, storage.revision, this.runtime.storageId(storage), inference.id, inference.revision, this.workspace]);

    try { this.persistence.setItem(SELECTION_KEY, JSON.stringify({ inference: { id: inference.id, revision: inference.revision }, storage: { id: storage.id, revision: storage.revision }, workspace: this.workspace })); } catch (error) { this.cacheError = errorText(error); }

    const cached = decodeCache(this.persistence.getItem(CACHE_KEY), this.scope);

    if (cached) {
      this.catalog = cached.catalog.filter(c => this.matchesWorkspace(c.workspace));
      for (const window of cached.windows) if (this.matchesWorkspace(window.chat.workspace)) this.entries.set(window.chat.sessionId, this.entry(window.chat, window));
      this.selected = cached.selected;
    }

    this.status = 'Revalidating recent chats…'; this.emit(true);
    const selected = this.current();

    if (selected) void this.open(selected.chat);

    await this.refreshCatalog();

    return true;
  }
  private entry(chat: SavedChat, cached?: WindowCache): Entry { return { chat, messages: cached?.messages || [], draft: cached?.draft || '', draftNotice: cached?.draftNotice, recovery: cached?.recovery, draftRevision: 0, stale: true, pending: false, validation: 'unknown', count: LIMITS.messages, revealed: new Set() }; }
  private genuinelyLocal(entry: Entry) { return entry.validation === 'local' && !entry.chat.reference && !entry.handle?.snapshot().reference; }
  private captureRecovery(entry: Entry) {
    const snapshot = entry.snapshot;

    if (entry.pending || snapshot?.busy || snapshot?.dirty || snapshot?.saving || snapshot?.saveError || snapshot?.phase === 'interrupted') {
      entry.recovery = mergeRecovery(entry.recovery, { reason: short(snapshot?.saveError || 'Unconfirmed local work: not proof of a saved checkpoint. Previews are never replayed.', 400), reference: entry.chat.reference, phase: snapshot?.phase || 'pending', messages: snapshot ? previews(snapshot) : entry.messages.slice(-LIMITS.messages), submission: entry.submission?.slice(0, LIMITS.draft) });
      entry.recovery.reason = recoveryReason(entry.recovery.reason, entry.recovery.evicted);
    }
  }
  private invalidate(entry: Entry, validation: 'unknown' | 'missing') {
    if (entry.handle) { entry.snapshot = entry.handle.snapshot(); entry.messages = previews(entry.snapshot, entry.count, entry.revealed); entry.chat = { ...entry.chat, reference: entry.snapshot.reference || entry.chat.reference }; }

    this.captureRecovery(entry);
    entry.validation = validation; entry.stale = true; entry.unsubscribe?.(); entry.unsubscribe = undefined;
    entry.handle?.stop(); entry.handle = undefined;
    entry.error = validation === 'missing' ? 'Chat is missing, inaccessible or assigned to another workspace. Revalidate before continuing.' : 'Catalog validation unavailable. Revalidate before continuing.';
  }
  async refreshCatalog() {
    if (this.suspended || !this.runtime || !this.storage) return;

    const generation = this.generation, request = ++this.catalogRequest;

    try {
      const { chats } = await this.runtime.list(this.storage);

      if (generation !== this.generation || request !== this.catalogRequest) return;

      this.catalogReady = true;
      this.allCatalog = chats.filter(c => this.matchesWorkspace(c.workspace)).map(c => ({ ...c, label: short(c.label, 200) }));
      this.catalog = this.allCatalog.slice(0, Math.max(LIMITS.chats, this.catalog.length));
      this.status = this.allCatalog.length > this.catalog.length ? `Showing ${this.catalog.length} recent chats; Load older chats for more.` : 'Recent chats up to date';
      this.error = undefined;

      for (const entry of this.entries.values()) {
        const latest = this.allCatalog.find(c => c.sessionId === entry.chat.sessionId);

        if (!latest && !this.genuinelyLocal(entry)) { this.invalidate(entry, 'missing'); continue; }

        if (latest) {
          entry.validation = 'valid';

          if (!entry.restoring && (!entry.handle || !entry.snapshot?.busy && !entry.snapshot?.dirty && latest.reference !== entry.chat.reference)) {
            entry.unsubscribe?.(); entry.handle = undefined; entry.stale = true; entry.chat = latest; void this.open(latest, false);
          } else if (entry.handle) entry.stale = false;
        }
      }

      if (!this.selected && this.catalog.length) void this.open(this.catalog[0]);

      this.schedule(); this.emit(true);
    } catch (error) { if (generation === this.generation && request === this.catalogRequest) { this.catalogReady = false; for (const entry of this.entries.values()) if (!this.genuinelyLocal(entry)) this.invalidate(entry, 'unknown'); this.error = errorText(error); this.status = 'Catalog revalidation failed; sending disabled for saved chats.'; this.emit(true); } }
  }
  loadOlderChats() { this.catalog = this.allCatalog.slice(0, this.catalog.length + LIMITS.chats); this.emit(true); }
  hasOlderChats() { return this.catalog.length < this.allCatalog.length; }
  async open(chat: SavedChat, select = true) {
    if (this.suspended || !this.runtime || !this.inference || !this.storage || !this.matchesWorkspace(chat.workspace)) return;

    if (select) this.selected = chat.sessionId;

    let entry = this.entries.get(chat.sessionId);

    if (!entry) { entry = this.entry(chat); this.entries.set(chat.sessionId, entry); }

    this.entries.delete(chat.sessionId); this.entries.set(chat.sessionId, entry);

    if (this.catalogReady && !this.genuinelyLocal(entry)) entry.validation = this.allCatalog.some(c => c.sessionId === chat.sessionId) ? 'valid' : 'missing';

    this.flush(); this.emit(true);

    if (entry.validation === 'missing') { this.invalidate(entry, 'missing'); this.emit();

      return; }

    if (entry.handle && !entry.stale || entry.restoring) return;

    entry.unsubscribe?.(); entry.handle = undefined;
    entry.restoring = true; entry.error = undefined; this.emit();
    const generation = this.generation, lifecycle = this.lifecycle;

    try {
      const handle = await this.runtime.restore(this.inference, this.storage, chat.sessionId, chat.reference);

      if (generation !== this.generation || this.suspended || lifecycle !== this.lifecycle) { entry.restoring = false; handle.stop();

        return; }

      entry.restoring = false;

      if ((entry as Entry).validation === 'missing') { handle.stop(); this.invalidate(entry, 'missing'); this.emit();

        return; }

      const latest = this.allCatalog.find(c => c.sessionId === chat.sessionId);

      if (latest && latest.reference !== chat.reference) { handle.stop(); entry.chat = latest; void this.open(latest, false);

        return; }

      this.attach(entry, handle);
    } catch (error) { if (generation === this.generation) { entry.error = `Restore failed: ${errorText(error)} Use Change connections / workspace to select the saved model if required.`; entry.restoring = false; this.emit(); } }
  }
  create() { return this.createSession(true); }
  /** Create an identity for an explicit destination without changing navigation. */
  createSession(select = false): string | undefined {
    if (this.suspended || !this.runtime || !this.inference || !this.storage || !this.acceptsWorkspace(this.workspace)) return;

    try {
      const handle = this.runtime.create(this.inference, this.storage, this.workspace);
      const snapshot = handle.snapshot();

      if (!snapshot.sessionId) throw Error('Runtime returned no conversation identity');

      const chat = { sessionId: snapshot.sessionId, reference: snapshot.reference || '', label: snapshot.title, updatedAt: new Date().toISOString(), messageCount: 0, workspace: this.workspace };
      const entry = this.entry(chat);

      entry.validation = 'local';

      if (this.entries.has(chat.sessionId)) { handle.stop();

        throw Error('Runtime returned an existing conversation identity'); }

      this.entries.set(chat.sessionId, entry);

      if (select) this.selected = chat.sessionId;

      this.attach(entry, handle); this.flush(); this.emit(true);

      return chat.sessionId;
    } catch (error) { this.error = errorText(error); this.emit(); }
  }
  private attach(entry: Entry, handle: Handle) {
    const generation = this.generation;

    entry.handle = handle;

    const read = () => {
      if (generation !== this.generation || entry.handle !== handle || entry.validation === 'missing') return;

      const snapshot = handle.snapshot();

      entry.snapshot = snapshot; entry.messages = previews(snapshot, entry.count, entry.revealed);
      const becameDurable = entry.validation === 'local' && !!snapshot.reference;

      if (becameDurable) entry.validation = 'unknown';

      entry.stale = entry.validation !== 'valid' && entry.validation !== 'local';
      const previous = entry.chat;

      entry.chat = { ...entry.chat, label: short(snapshot.title, 200), reference: snapshot.reference || entry.chat.reference, messageCount: snapshot.messages.length };
      const changed = previous.label !== entry.chat.label || previous.reference !== entry.chat.reference || previous.messageCount !== entry.chat.messageCount;

      if (changed || !this.catalog.some(c => c.sessionId === entry.chat.sessionId)) this.catalog = [entry.chat, ...this.catalog.filter(c => c.sessionId !== entry.chat.sessionId)];

      this.schedule(); this.emit(changed);

      // The pre-creation catalog is not evidence about this newly saved chat.
      // Require a fresh successful authorization result before further writes.
      if (becameDurable) void this.refreshCatalog();
    };

    entry.read = read;
    entry.unsubscribe = handle.subscribe(() => {
      this.reads.add(read);

      if (!this.renderTimer) this.renderTimer = setTimeout(() => { this.renderTimer = undefined; const reads = [...this.reads];

        this.reads.clear(); for (const update of reads) update(); }, 50);
    });
    read();

    for (const [id, old] of this.entries) {
      if (this.entries.size <= 6) break;

      if (id !== this.selected && !old.pending && !old.restoring && !old.snapshot?.busy && !old.snapshot?.dirty && !old.recovery && !old.draft) { old.unsubscribe?.(); this.entries.delete(id); }
    }
  }
  setDraft(text: string) { if (this.selected) this.setSessionDraft(this.selected, text); }
  setSessionDraft(sessionId: string, text: string) { const entry = this.entries.get(sessionId);

    if (entry) { entry.draft = text; entry.draftRevision++; this.schedule(); this.emit(); } }
  canSend(entry = this.current()) { if (entry?.validation === 'local' && !this.genuinelyLocal(entry)) entry.read?.();

    return !this.suspended && !!entry?.handle && !entry.stale && !entry.pending && !entry.restoring && !entry.handle.snapshot().busy && entry.handle.snapshot().phase === 'idle'; }
  send(): boolean { return this.selected ? this.sendSession(this.selected) : false; }
  sendSession(sessionId: string): boolean {
    const entry = this.entries.get(sessionId);

    if (!entry || !this.canSend(entry) || !entry.draft.trim()) return false;

    if (entry.draft.length > LIMITS.prompt) { entry.error = 'Prompt exceeds the runtime limit of 128 KiB characters; edit it before sending. Nothing was shortened.'; this.emit();

      return false; }

    return this.submit(entry, entry.draft);
  }
  continue(): boolean { return this.selected ? this.continueSession(this.selected) : false; }
  continueSession(sessionId: string): boolean {
    const entry = this.entries.get(sessionId);

    if (entry?.validation === 'local' && !this.genuinelyLocal(entry)) entry.read?.();

    const snapshot = entry?.handle?.snapshot();

    if (this.suspended || !entry?.handle || entry.stale || entry.pending || entry.restoring || snapshot?.busy || snapshot?.phase !== 'interrupted') return false;

    return this.submit(entry);
  }
  submitDiscussion(sessionId: string, text: string, contexts: readonly import('./composite-draft.ts').ContextReference[], scope: string): Promise<boolean> {
    return new Promise(resolve => {
      const entry = this.entries.get(sessionId);

      if (scope !== this.scope || !entry || !this.canSend(entry) || !text.trim() || text.length > LIMITS.prompt || !contexts.length) { resolve(false);

        return; }

      this.submit(entry, text, structuredClone({ scope, contexts }), resolve);
    });
  }
  /** Explicit context send, through the same admission/recovery path as text. */
  sendDiscussion(sessionId: string, text: string, contexts: readonly import('./composite-draft.ts').ContextReference[], scope: string): boolean {
    const entry = this.entries.get(sessionId);

    if (scope !== this.scope || !entry || !this.canSend(entry) || !text.trim() || text.length > LIMITS.prompt || !contexts.length) return false;

    return this.submit(entry, text, structuredClone({ scope, contexts }));
  }
  private submit(entry: Entry, text?: string, discussion?: { scope: string; contexts: readonly import('./composite-draft.ts').ContextReference[] }, completed?: (success: boolean) => void): boolean {
    const handle = entry.handle!;
    const generation = this.generation, lifecycle = this.lifecycle, revision = entry.draftRevision;

    entry.submission = text; entry.pending = true; entry.error = undefined;
    let result: Promise<void>;

    try { result = handle.send(text, discussion); } catch (error) { entry.pending = false; entry.submission = undefined; entry.error = errorText(error); completed?.(false); this.emit();

      return false; }

    // BrowserChat publishes busy synchronously only after text/phase admission.
    if (!discussion && text !== undefined && handle.snapshot().busy) entry.draft = '';

    this.emit(); this.schedule();
    void result.then(() => {
      const active = generation === this.generation && lifecycle === this.lifecycle;

      completed?.(active && !handle.snapshot().error && handle.snapshot().phase === 'idle');

      if (active && !discussion && text !== undefined && entry.draftRevision === revision) entry.draft = '';
    }).catch(error => {
      completed?.(false);

      if (generation !== this.generation || lifecycle !== this.lifecycle) return;

      entry.error = errorText(error);

      if (!discussion && text !== undefined) {
        if (entry.draftRevision === revision && !entry.draft) entry.draft = text;
        else { entry.recovery = mergeRecovery(entry.recovery, { reason: 'Rejected submission retained separately; your newer draft was not overwritten.', reference: entry.chat.reference, phase: entry.snapshot?.phase || 'unknown', messages: [], submission: text.slice(0, LIMITS.draft) }); entry.recovery.reason = recoveryReason(entry.recovery.reason, entry.recovery.evicted); }
      }
    }).finally(() => { if (generation === this.generation) { entry.pending = false; entry.submission = undefined; entry.read?.(); this.schedule(); this.emit(); } });

    return true;
  }
  stop() { if (this.selected) this.stopSession(this.selected); }
  stopSession(sessionId: string) { this.entries.get(sessionId)?.handle?.stop(); }
  retryRestore() { return this.selected ? this.restoreSession(this.selected) : Promise.resolve(); }
  async restoreSession(sessionId: string) {
    const entry = this.entries.get(sessionId);

    if (this.suspended || !entry) return;

    const generation = this.generation;

    await this.refreshCatalog();

    if (this.suspended || generation !== this.generation || entry.validation === 'missing' || entry.validation === 'unknown') return;

    if (entry.snapshot?.dirty || entry.snapshot?.busy) { entry.error = 'Current handle has unsaved work. Retry save or Stop before replacing it.'; this.emit();

      return; }

    entry.unsubscribe?.(); entry.handle = undefined; entry.stale = true;
    await this.open(entry.chat, false);
  }
  retrySave() { return this.selected ? this.retrySessionSave(this.selected) : Promise.resolve(); }
  async retrySessionSave(sessionId: string) {
    const entry = this.entries.get(sessionId);

    if (entry?.validation === 'local' && !this.genuinelyLocal(entry)) entry.read?.();

    if (this.suspended || !entry?.handle || entry.stale || entry.pending || entry.restoring || !entry.snapshot?.dirty || entry.snapshot?.busy) return;

    try { await entry.handle.retrySave(); entry.read?.(); } catch (error) { entry.error = errorText(error); this.emit(); }
  }
  loadOlderMessages() { const entry = this.current();

    if (entry?.snapshot) { entry.count += LIMITS.messages; entry.messages = previews(entry.snapshot, entry.count, entry.revealed); this.emit(); } }
  reveal(id: string) { const entry = this.current();

    if (entry?.snapshot) { entry.revealed.add(id); entry.messages = previews(entry.snapshot, entry.count, entry.revealed); this.emit(); } }
  private schedule() { if (!this.timer) this.timer = setTimeout(() => { this.timer = undefined; this.flush(); }, 750); }
  flush() {
    if (!this.scope) return;

    // Flush one pending read per handle before serializing, not every token.
    const reads = [...this.reads];

    this.reads.clear(); for (const read of reads) read();
    const windows: WindowCache[] = [...this.entries.values()].reverse().slice(0, LIMITS.windows).map(e => {
      const snapshot = e.snapshot;

      this.captureRecovery(e);
      const recovery = e.recovery ? { ...e.recovery } : undefined;

      return { chat: e.chat, messages: snapshot ? previews(snapshot) : e.messages.slice(-LIMITS.messages), draft: e.draft.slice(0, LIMITS.draft), draftNotice: e.draft.length > LIMITS.draft ? 'Only the first 8192 draft characters were cached. The original was not shortened for sending.' : e.draftNotice, recovery };
    });
    const cache: Cache = { version: 2, scope: this.scope, selected: this.selected, catalog: this.catalog.slice(0, LIMITS.chats), windows };
    let raw = JSON.stringify(cache);

    while (bytes(raw) > LIMITS.bytes && windows.some(w => w.messages.length || w.recovery?.messages.length)) {
      for (const window of windows) { window.messages = window.messages.slice(Math.ceil(window.messages.length / 2));

        if (window.recovery?.messages.length) { window.recovery.messages = window.recovery.messages.slice(Math.ceil(window.recovery.messages.length / 2)); window.recovery.evicted = true; window.recovery.reason = recoveryReason(window.recovery.reason, true); } }

      raw = JSON.stringify(cache);
    }

    try { if (bytes(raw) > LIMITS.bytes) throw Error('Cache metadata exceeds budget');

      this.persistence.setItem(CACHE_KEY, raw); } catch (error) { this.cacheError = `Local cache unavailable: ${errorText(error)}`; }
  }
  dispose() { this.flush(); this.reset(); this.listeners.clear(); this.navListeners.clear(); }
}
