import { BoardPoller, BoardWriteUncertain, type BoardAttempt, type BoardBase, type BoardStore } from '../../../hosted/board-store';
import { boardDocumentSchema, type BoardDocument } from '../../../src/board-document';
import { parseDraft } from '../../../src/pilot-scene';

export type RestoreGuard = () => void;
export type RestorationCommit = (() => void) & { cancel?: (error: unknown) => void };
export type PrepareRestore = (document: BoardDocument, guard: RestoreGuard) => Promise<RestorationCommit>;
/** Foreground, explicit-effect owner. No automatic save, reload, replay or send. */
export class BoardSync {
  // Process-local recovery survives screen remounts. Keyed by exact originating
  // board + selected logical storage; metadata never grants storage access.
  private static retained = new Map<string, BoardAttempt>();
  private static pending = new Map<string, number>();
  private static owners = new Map<string, Set<BoardSync>>();
  private localUncertain?: BoardAttempt;
  get uncertain() { return this.recoveryKey ? BoardSync.retained.get(this.recoveryKey) : this.localUncertain; }
  private get pendingWrite() { return this.saving || !!(this.recoveryKey && BoardSync.pending.get(this.recoveryKey)); }
  private notifyOrigin() {
    if (!this.recoveryKey) return;

    for (const owner of BoardSync.owners.get(this.recoveryKey) || []) {
      owner.operation++; owner.blocked = true;
      owner.status = 'Originating write pending or uncertain; reconcile before reload/save'; owner.changed();
    }
  }
  base: BoardBase = null;
  dirty = true;
  status = 'Open the remote head before saving';
  blocked = true;
  private generation = 0;
  private edit = 0;
  private operation = 0;
  private saving = false;
  private abort = new AbortController();
  private poller: BoardPoller;
  constructor(readonly store: BoardStore, private changed: () => void, private recoveryKey?: string) {
    if (recoveryKey) {
      const owners = BoardSync.owners.get(recoveryKey) || new Set<BoardSync>();

      owners.add(this); BoardSync.owners.set(recoveryKey, owners);
    }

    this.poller = new BoardPoller(store, () => this.base?.etag || null, () => this.dirty, (_head, disposition) => { this.blocked = true; this.status = disposition === 'dirty-conflict' ? 'Remote conflict; local scene and draft retained' : 'Remote change; reload deliberately'; changed(); }, error => { this.blocked = true; this.status = `Storage unavailable; local edits retained: ${String(error)}`; changed(); });
  }
  edited() { this.edit++; this.dirty = true; this.changed(); }
  suspend() { this.operation++; this.generation++; this.abort.abort(); this.poller.stop(); this.blocked = true; this.status = 'Suspended; resume and inspect remote head explicitly'; this.changed(); }
  resume() { this.abort = new AbortController(); this.poller.start(); this.status = 'Foreground; inspect/reload remote head before saving'; this.changed(); }
  dispose() {
    this.suspend(); this.store.dispose();

    if (this.recoveryKey) {
      const owners = BoardSync.owners.get(this.recoveryKey);

      owners?.delete(this);

      if (!owners?.size) BoardSync.owners.delete(this.recoveryKey);
    }
  }
  async load(prepare?: PrepareRestore): Promise<BoardDocument | null> {
    if (this.uncertain || this.pendingWrite) throw Error('Reconcile or finish the captured write first');

    const generation = this.generation, edit = this.edit, operation = ++this.operation;

    this.blocked = true; this.status = 'Preparing remote board; saving blocked'; this.changed();

    const guard = () => {
      if (this.uncertain || this.pendingWrite) throw Error('Originating write requires reconciliation');

      if (generation !== this.generation) throw Error('Board lifecycle changed');

      if (operation !== this.operation) throw Error('Restoration superseded');

      if (edit !== this.edit) throw Error('Local edits changed during reload; remote not applied');
    };

    let commit: RestorationCommit | undefined;

    try {
    const snapshot = await this.store.load(this.abort.signal);

    guard();

    if (snapshot && !('version' in snapshot.payload)) throw Error('Legacy contexts-only board: retained unchanged; full restoration unavailable. No overwrite permitted.');

    const document = snapshot ? boardDocumentSchema.parse(snapshot.payload) : null;

    if (document) parseDraft(document.scene);

    commit = document && prepare ? await prepare(document, guard) : undefined;
    guard();
    // No await between the final edit/authority fence, application and adoption.
    commit?.();
    this.base = snapshot?.base || null; this.blocked = false; this.dirty = document ? false : this.dirty; this.status = document ? 'Remote board loaded' : 'No remote board; explicit Save creates its first head'; this.poller.start(); this.changed();

    return document;
    } catch (error) {
      commit?.cancel?.(error);

      if (operation === this.operation) { this.blocked = true; this.status = `${String(error)} Local recovery retained`; this.changed(); }

      throw error;
    }
  }
  async save(document: BoardDocument) {
    const parsed = boardDocumentSchema.parse(document);

    parseDraft(parsed.scene);

    if (this.blocked || this.uncertain || this.pendingWrite) throw Error('Inspect remote state before saving; local edits retained');

    if (this.recoveryKey) {
      BoardSync.pending.set(this.recoveryKey, (BoardSync.pending.get(this.recoveryKey) || 0) + 1);
      this.notifyOrigin();
    }

    const edit = this.edit, generation = this.generation, operation = ++this.operation;

    this.saving = true;
    // A single captured write, never a loop/retry. Older completion cannot clear
    // newer dirty edits. A failure locks saves until deliberate read-only recovery.
    this.blocked = true; this.status = 'Saving captured board revision'; this.changed();

    try {
      const saved = await this.store.save(parsed, this.base, this.abort.signal);

      if (generation !== this.generation || operation !== this.operation) throw Error('Write completed after lifecycle change; inspect remote state explicitly');

      this.base = saved.base; this.dirty = this.edit !== edit; this.blocked = false; this.status = this.dirty ? 'Captured revision saved; newer local edits remain' : 'Board saved';
    } catch (error) {
      // Retain the exact originating attempt even when suspension/disposal has
      // invalidated UI adoption. A possibly executed write never resolves success.
      if (error instanceof BoardWriteUncertain) {
        this.localUncertain = error.attempt;

        if (this.recoveryKey) BoardSync.retained.set(this.recoveryKey, error.attempt);

        this.notifyOrigin();
      }

      if (generation !== this.generation || operation !== this.operation) throw error;

      this.status = `${String(error)} Local scene and draft retained.`;

      throw error;
    } finally {
      this.saving = false;

      if (this.recoveryKey) {
        const count = (BoardSync.pending.get(this.recoveryKey) || 1) - 1;

        if (count) BoardSync.pending.set(this.recoveryKey, count); else BoardSync.pending.delete(this.recoveryKey);
      }

      this.changed();
    }
  }
  async reconcile() {
    if (this.pendingWrite) throw Error('Wait for originating write acknowledgement');

    if (!this.uncertain) return;

    const generation = this.generation, operation = ++this.operation;
    const result = await this.store.reconcile(this.uncertain, this.abort.signal);

    if (generation !== this.generation || operation !== this.operation) return;

    const status = `Read-only reconciliation: ${result.status}. Local recovery retained; reload explicitly before any further write.`;

    // No new revision IDs or automatic replay, regardless of result.
    this.localUncertain = undefined;

    if (this.recoveryKey) BoardSync.retained.delete(this.recoveryKey);

    this.notifyOrigin(); this.status = status; this.blocked = true; this.changed();
  }
}
