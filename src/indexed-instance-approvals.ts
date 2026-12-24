import { instanceApprovalKey, nextInstanceApproval, type InstanceApproval, type InstanceApprovalStore } from './instance-approvals';
import type { InstanceDescriptor } from './instance-config';

/** Host-origin only; never page KV or content-script-readable chrome.storage. */
export class IndexedInstanceApprovalStore implements InstanceApprovalStore {
  private database?: Promise<IDBDatabase>;
  private db() {
    return this.database ??= new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('github-ultimate-instance-approvals', 1);

      request.onupgradeneeded = () => request.result.createObjectStore('approvals');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(new Error('Installation approval storage unavailable.'));
    });
  }
  async all(): Promise<InstanceApproval[]> {
    const db = await this.db();

    return new Promise((resolve, reject) => {
      const tx = db.transaction('approvals', 'readonly');
      const request = tx.objectStore('approvals').getAll();

      tx.oncomplete = () => resolve(request.result);
      tx.onabort = tx.onerror = () => reject(new Error('Installation approval read failed.'));
    });
  }
  async change(descriptor: InstanceDescriptor, expectedGeneration: number | null, enabled: boolean): Promise<InstanceApproval> {
    const db = await this.db();

    return new Promise((resolve, reject) => {
      const tx = db.transaction('approvals', 'readwrite'), store = tx.objectStore('approvals');
      const request = store.getAll();
      let next: InstanceApproval;
      let failure: unknown;

      request.onsuccess = () => {
        try {
          next = nextInstanceApproval(request.result, descriptor, expectedGeneration, enabled);
          store.put(next, instanceApprovalKey(next.descriptor));
        } catch (error) { failure = error; tx.abort(); }
      };

      tx.oncomplete = () => resolve(next);
      tx.onabort = tx.onerror = () => reject(failure ?? new Error('Installation approval update failed.'));
    });
  }
}
