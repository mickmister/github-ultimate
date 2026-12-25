import type { Persistence } from './contracts';

/** Hydrated synchronous previews; at most one in-flight write and a removal
 * barrier + latest value per admitted key. Never enqueue streaming snapshots. */
export class AsyncCache implements Persistence {
  private values = new Map<string, string>();
  private pending = new Map<string, { remove: boolean; value?: string }>();
  private running?: Promise<void>;
  private failure?: Error;
  private ready = false;
  private storage: { getItem(key: string): Promise<string | null>; setItem(key: string, value: string): Promise<unknown>; removeItem(key: string): Promise<unknown> };
  private keys: string[];
  private notify: (error: Error) => void;
  private listeners = new Set<(error: Error) => void>();
  subscribeErrors(listener: (error: Error) => void) { this.listeners.add(listener);

    return () => { this.listeners.delete(listener); }; }
  constructor(storage: AsyncCache['storage'], keys: string[], notify: (error: Error) => void = () => {}) { this.storage = storage; this.keys = [...new Set(keys)]; this.notify = notify; }
  async hydrate() {
    const values = await Promise.all(this.keys.map(async key => [key, await this.storage.getItem(key)] as const));

    for (const [key, value] of values) if (value && new TextEncoder().encode(value).length <= 262144) this.values.set(key, value);
    this.ready = true;
  }
  private check(key: string) {
    if (!this.ready) throw Error('Native cache has not hydrated');

    if (!this.keys.includes(key)) throw Error('Unsupported cache key');

    if (this.failure) throw this.failure;
  }
  getItem(key: string) { this.check(key);

    return this.values.get(key) ?? null; }
  setItem(key: string, value: string) {
    this.check(key);

    if (new TextEncoder().encode(value).length > 262144) throw Error('Native cache exceeds budget');

    this.values.set(key, value);
    this.pending.set(key, { remove: this.pending.get(key)?.remove || false, value });
    this.pump();
  }
  removeItem(key: string) {
    this.check(key); this.values.delete(key);
    this.pending.set(key, { remove: true }); this.pump();
  }
  private pump() {
    if (this.running || this.failure || !this.pending.size) return;

    this.running = this.run().finally(() => { this.running = undefined;

      if (!this.failure) this.pump(); });
  }
  private async run() {
    while (this.pending.size) {
      const [key, update] = this.pending.entries().next().value!;

      this.pending.delete(key);

      try {
        if (update.remove) await this.storage.removeItem(key);

        if (update.value !== undefined) await this.storage.setItem(key, update.value);
      } catch {
        // Retain the latest state, including a failed deletion barrier, for retry.
        const latest = this.pending.get(key);

        this.pending.set(key, latest ? { ...latest, remove: update.remove || latest.remove } : update);
        this.failure = Error('Native cache write failed; local recovery may be unavailable');
        this.notify(this.failure); for (const listener of this.listeners) listener(this.failure);

        return;
      }
    }
  }
  /** Explicit recovery after reporting the durable failure; no lost snapshots. */
  async retry() { if (this.running) await this.running;

    this.failure = undefined; this.pump(); await this.drain(); }
  async drain() {
    do { this.pump();

      if (this.running) await this.running;

      if (this.failure) throw this.failure; } while (this.pending.size || this.running);
  }
}
