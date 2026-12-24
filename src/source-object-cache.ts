import { sha1 } from '@noble/hashes/legacy.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { searchSource, type SourcePattern } from './source-search';
import { sourceLimits } from './source-limits';

export type SourceObject = { key: string; bytes: Uint8Array; touched: number };
export interface SourceObjectStore {
  get(key: string): Promise<SourceObject | undefined>;
  put(value: SourceObject): Promise<void>;
}

export function verifySourceBytes(oid: string, bytes: Uint8Array, size: number) {
  if (!/^[a-f0-9]{40}$/.test(oid) || bytes.length !== size || size > sourceLimits.fileBytes) throw Error('Source blob size mismatch.');

  const hash = sha1.create().update(new TextEncoder().encode(`blob ${size}\0`)).update(bytes).digest();

  if (bytesToHex(hash) !== oid) throw Error('Source blob integrity mismatch.');
}

/** Worker-owned immutable objects. Cache keys include the caller's authorization partition.
 * No path, mutable ref or chat transcript is used as a blob identity. */
export class SourceObjectCache {
  private resident = new Map<string, SourceObject>();
  private residentBytes = 0;
  private persistenceError?: string;
  constructor(private store?: SourceObjectStore, readonly memoryBudget = sourceLimits.residentBytes) {}
  private key(partition: string, oid: string) {
    if (!partition || partition.length > 2000 || !/^[a-f0-9]{40}$/.test(oid)) throw Error('Invalid source cache identity.');

    return JSON.stringify([partition, oid]);
  }
  private retain(value: SourceObject) {
    const old = this.resident.get(value.key);

    if (old) this.residentBytes -= old.bytes.length * 3;

    this.resident.delete(value.key);
    // Reserve raw bytes + worst-case UTF-16 text; transient RPC/decoder overhead is additional.
    const cost = value.bytes.length * 3;

    while (this.resident.size && this.residentBytes + cost > this.memoryBudget) {
      const key = this.resident.keys().next().value!, evicted = this.resident.get(key)!;

      this.residentBytes -= evicted.bytes.length * 3; this.resident.delete(key);
    }

    if (cost <= this.memoryBudget) { this.resident.set(value.key, value); this.residentBytes += cost; }
  }
  async get(partition: string, oid: string, size: number) {
    const key = this.key(partition, oid);
    let value = this.resident.get(key);
    let tier: 'memory' | 'disk' = 'memory';

    if (!value && this.store) {
      try { value = await this.store.get(key); tier = 'disk'; }
      catch { this.persistenceError = 'Source cache storage unavailable; source will be fetched again.'; }
    }

    if (!value) return undefined;

    verifySourceBytes(oid, value.bytes, size);
    value.touched = Date.now(); this.retain(value);

    return { value, tier };
  }
  async put(partition: string, oid: string, bytes: Uint8Array) {
    verifySourceBytes(oid, bytes, bytes.length);
    const value = { key: this.key(partition, oid), bytes, touched: Date.now() };

    if (this.store) {
      try { await this.store.put(value); }
      catch { this.persistenceError = 'Source cache storage unavailable; current source remains usable in memory.'; }
    }

    this.retain(value);

    return this.status();
  }
  async read(partition: string, oid: string, size: number) {
    const cached = await this.get(partition, oid, size);

    if (!cached) return undefined;

    const text = new TextDecoder('utf-8', { fatal: true }).decode(cached.value.bytes);

    if (text.includes('\0')) throw Error('Binary source is not searchable UTF-8 text.');

    return { text, tier: cached.tier };
  }
  async search(partition: string, oid: string, size: number, pattern: SourcePattern) {
    const cached = await this.read(partition, oid, size);

    return cached ? { ...searchSource(cached.text, pattern), tier: cached.tier } : undefined;
  }
  async tree(partition: string, oid: string, entries?: unknown[]) {
    const key = `tree:${this.key(partition, oid)}`;

    // Directory payloads are immutable and verified by the caller against the tree OID.
    try {
      if (entries) {
        const bytes = new TextEncoder().encode(JSON.stringify(entries));

        if (bytes.length > 2 * 1024 * 1024) throw Error('Directory metadata exceeds cache limit.');

        await this.store?.put({ key, bytes, touched: Date.now() });

        return;
      }

      const value = await this.store?.get(key);

      if (!value) return;

      if (value.bytes.length > 2 * 1024 * 1024) throw Error('Cached directory exceeds limit.');

      return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(value.bytes)) as unknown[];
    } catch { this.persistenceError = 'Source directory cache unavailable; metadata will be fetched again.'; }
  }
  status() { return { residentBytes: this.residentBytes, residentObjects: this.resident.size, memoryBudget: this.memoryBudget, persistenceError: this.persistenceError ?? null }; }
}

/** Disk eviction and payload publication share one transaction. No network/await inside it. */
export class IndexedSourceObjectStore implements SourceObjectStore {
  private database: Promise<IDBDatabase>;
  constructor(name = 'github-ultimate-source-objects-v1', private diskBudget = sourceLimits.diskBytes, private entryBudget = sourceLimits.diskEntries) {
    this.database = new Promise((resolve, reject) => {
      const request = indexedDB.open(name, 1);

      request.onupgradeneeded = () => {
        request.result.createObjectStore('objects', { keyPath: 'key' });
        request.result.createObjectStore('metadata', { keyPath: 'key' });
      };

      request.onsuccess = () => { request.result.onversionchange = () => request.result.close(); resolve(request.result); };

      request.onerror = request.onblocked = () => reject(Error('Source database unavailable.'));
    });
    void this.database.catch(() => {});
  }
  async get(key: string): Promise<SourceObject | undefined> {
    const database = await this.database;

    return new Promise((resolve, reject) => {
      const tx = database.transaction(['objects', 'metadata'], 'readwrite'), request = tx.objectStore('objects').get(key);

      request.onsuccess = () => {
        const value = request.result as SourceObject | undefined;

        if (value) tx.objectStore('metadata').put({ key, size: value.bytes.length, touched: Date.now() });
      };

      tx.oncomplete = () => resolve(request.result);
      tx.onabort = tx.onerror = () => reject(Error('Source cache read failed.'));
    });
  }
  async put(value: SourceObject) {
    if (value.bytes.length > this.diskBudget) return;

    const database = await this.database;

    await new Promise<void>((resolve, reject) => {
      const tx = database.transaction(['objects', 'metadata'], 'readwrite'), objects = tx.objectStore('objects'), metadata = tx.objectStore('metadata');
      const request = metadata.getAll();

      request.onsuccess = () => {
        const entries = (request.result as { key: string; size: number; touched: number }[]).filter(entry => entry.key !== value.key).sort((a, b) => a.touched - b.touched);
        let bytes = entries.reduce((total, entry) => total + entry.size, value.bytes.length), count = entries.length + 1;

        for (const entry of entries) {
          if (bytes <= this.diskBudget && count <= this.entryBudget) break;

          objects.delete(entry.key); metadata.delete(entry.key); bytes -= entry.size; count--;
        }

        objects.put(value); metadata.put({ key: value.key, size: value.bytes.length, touched: value.touched });
      };

      tx.oncomplete = () => resolve();
      tx.onabort = tx.onerror = () => reject(Error('Source cache write failed.'));
    });
  }
}
