import { expect, type Worker } from '@playwright/test';

type ObservedWrite = { database: string; stores: string[]; durability: string; completed: boolean };
type ObservedWorker = typeof globalThis & { __writeDurability: ObservedWrite[] };

/** Observe actual Chromium transactions, not a mock store or a delay at shutdown. */
export async function observeDurability(worker: Worker) {
  await worker.evaluate(() => {
    const original = IDBDatabase.prototype.transaction;
    const state = globalThis as ObservedWorker;

    state.__writeDurability = [];

    IDBDatabase.prototype.transaction = function (...args: Parameters<typeof original>) {
      const tx = original.apply(this, args);

      if (tx.mode === 'readwrite') {
        const write = { database: this.name, stores: Array.from(tx.objectStoreNames), durability: tx.durability, completed: false };

        state.__writeDurability.push(write);
        tx.addEventListener('complete', () => { write.completed = true; });
      }

      return tx;
    };
  });
}

export async function expectDurableWrites(worker: Worker, database: string, store: string) {
  const writes = await worker.evaluate(({ database, store }) => {
    const state = globalThis as ObservedWorker;

    return state.__writeDurability.filter(write => write.database === database && write.stores.includes(store));
  }, { database, store });

  expect(writes.length, `${database}/${store} must actually have been written`).toBeGreaterThan(0);
  expect(writes.map(write => write.durability)).toEqual(writes.map(() => 'strict'));
  expect(writes.map(write => write.completed)).toEqual(writes.map(() => true));
}
