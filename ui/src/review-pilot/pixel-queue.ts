import type { PixelRequest } from './discussion-boundary';
import type { BoardImage } from '../chat/contracts';

/** One DOM crop request in flight; every queued RPC keeps its own ID and result.
 * Closing authority rejects all occupants, late DOM replies are ignored. */
export class PixelQueue {
  private jobs = new Map<string, { request: PixelRequest; resolve(value: BoardImage): void; reject(error: Error): void; timer: ReturnType<typeof setTimeout> }>();
  private closed = false;
  constructor(private changed: (request?: PixelRequest) => void, private timeout = 15000) {}
  get size() { return this.jobs.size; }
  request(image: BoardImage, region: PixelRequest['region']): Promise<BoardImage> {
    if (this.closed) return Promise.reject(Error('Board authority closed'));

    if (image.mimeType !== 'image/png') return Promise.reject(Error('Cropping supports PNG only'));

    return new Promise((resolve, reject) => {
      const id = crypto.randomUUID();
      const timer = setTimeout(() => {
        const head = this.jobs.keys().next().value === id;

        this.jobs.delete(id); reject(Error('Board pixel boundary timed out'));

        if (head) this.changed(this.jobs.values().next().value?.request);
      }, this.timeout);

      this.jobs.set(id, { request: { id, base64: image.base64, region }, resolve, reject, timer });

      if (this.jobs.size === 1) this.changed(this.jobs.values().next().value?.request);
    });
  }
  complete(id: string, base64: string, error: string) {
    const job = this.jobs.get(id);

    // Only the current head can complete. Duplicate/stale/forged queued replies
    // cannot skip ahead, consume another result or replace a pending request.
    if (!job || this.jobs.keys().next().value !== id) return;

    clearTimeout(job.timer); this.jobs.delete(id);

    if (error) job.reject(Error(error)); else job.resolve({ base64, mimeType: 'image/png' });

    this.changed(this.jobs.values().next().value?.request);
  }
  close() {
    this.closed = true;

    for (const job of this.jobs.values()) { clearTimeout(job.timer); job.reject(Error('Board authority closed')); }

    this.jobs.clear(); this.changed(undefined);
  }
}
