import type { SourcePattern } from '../src/source-search';
import type { SourceObjectCache } from '../src/source-object-cache';

declare const SOURCE_SEARCH_WORKER_URL: string;
type Identity = { partition: string; oid: string };
export type SourceCacheRequest = { operation: 'status' } | { operation: 'validate'; pattern: SourcePattern } | Identity & (
  { operation: 'put'; bytes: Uint8Array } | { operation: 'read' | 'has'; size: number } | { operation: 'search'; size: number; pattern: SourcePattern } | { operation: 'tree'; entries?: unknown[] }
);
export interface SourceCacheClient {
  request<T>(request: SourceCacheRequest, signal?: AbortSignal): Promise<T>;
}
export type SourceCacheStatus = ReturnType<SourceObjectCache['status']>;

export class WorkerSourceCache implements SourceCacheClient {
  private worker?: Worker;
  private sequence = 0;
  private pending = new Map<number, { resolve(value: unknown): void; reject(error: Error): void; cleanup(): void }>();
  private reset(error: Error) {
    this.worker?.terminate(); this.worker = undefined;

    for (const task of this.pending.values()) { task.cleanup(); task.reject(error); }

    this.pending.clear();
  }
  request<T>(request: SourceCacheRequest, signal?: AbortSignal): Promise<T> {
    signal?.throwIfAborted();

    if (!this.worker) {
      this.worker = new Worker(typeof SOURCE_SEARCH_WORKER_URL === 'undefined' ? new URL('./source-search-worker.ts', import.meta.url) : new URL(SOURCE_SEARCH_WORKER_URL, import.meta.url), { type: 'module' });
      this.worker.onerror = this.worker.onmessageerror = () => this.reset(Error('Source search worker failed. Retry the read-only operation.'));

      this.worker.onmessage = event => {
        const task = this.pending.get(event.data.id);

        if (!task) return;

        this.pending.delete(event.data.id); task.cleanup();

        if (event.data.error) task.reject(Error(event.data.error)); else task.resolve(event.data.value);
      };
    }

    const id = ++this.sequence;

    return new Promise<T>((resolve, reject) => {
      // A worker termination interrupts synchronous matching too. Other in-flight reads fail explicitly.
      const abort = () => this.reset(Error('Source operation cancelled or timed out. Retry the read-only operation.'));
      const timer = setTimeout(abort, 30_000);

      signal?.addEventListener('abort', abort, { once: true });
      this.pending.set(id, { resolve: value => resolve(value as T), reject, cleanup: () => { clearTimeout(timer); signal?.removeEventListener('abort', abort); } });

      try { this.worker!.postMessage({ id, request }, request.operation === 'put' ? [request.bytes.buffer as ArrayBuffer] : []); }
      catch (error) { this.reset(error instanceof Error ? error : Error('Source worker unavailable.')); }
    });
  }
}

let cache: WorkerSourceCache | undefined;

export function browserSourceCache(): SourceCacheClient | undefined {
  return typeof Worker === 'undefined' ? undefined : cache ??= new WorkerSourceCache();
}
