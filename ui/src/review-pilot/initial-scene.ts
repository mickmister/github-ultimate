/** Local renderer initialization owns content, never connection authority.
 * Tokens are single-use and board/load exact. A newer edit or restoration
 * invalidates them; connection discovery/profile selection does not. */
export class InitialScene {
  private current?: { id: string; board: string };
  private pending = new Set<Promise<void>>();
  begin(board: string) {
    const owner = { id: crypto.randomUUID(), board };

    this.current = owner;

    return owner.id;
  }
  invalidate() { this.current = undefined; }
  /** A rejected operation releases the unchanged snapshot; only a committed
   * replacement consumes it. Settlement belongs to this exact load, never a
   * newer token. Keep callbacks pending rather than acknowledging lost data. */
  prepare() {
    const owner = this.current;
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });

    this.pending.add(pending);
    let settled = false;

    return (committed: boolean) => {
      if (settled) return;

      settled = true;

      if (committed && this.current === owner) this.invalidate();

      this.pending.delete(pending);
      release();
    };
  }
  async publish(id: string, board: string, apply: () => boolean) {
    const owner = this.current;

    if (!owner || owner.id !== id || owner.board !== board) return false;

    while (this.current === owner && this.pending.size) await Promise.all(this.pending);

    // No await between the final ownership fence and publication. A newer
    // operation must not slip between a boolean permission and the scene write.
    if (this.current !== owner || !apply()) return false;

    this.current = undefined;

    return true;
  }
  accept(id: string, board: string) {
    const owner = this.current;

    if (!owner || owner.id !== id || owner.board !== board) return false;

    this.current = undefined;

    return true;
  }
}
