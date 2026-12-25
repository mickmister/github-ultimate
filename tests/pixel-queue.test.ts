import { expect, test } from 'vitest';
import { PixelQueue } from '../ui/src/review-pilot/pixel-queue';
import type { PixelRequest } from '../ui/src/review-pilot/discussion-boundary';

test('deterministic simultaneous native crop occupancy: FIFO IDs, independent results, stale replies and close fencing', async () => {
  let head: PixelRequest | undefined; const seen: string[] = [];
  const queue = new PixelQueue(request => { head = request;

    if (request) seen.push(request.id); });
  const region = { x: 0, y: 0, width: 1, height: 1 };
  const first = queue.request({ base64: 'source-A', mimeType: 'image/png' }, region);
  const firstId = head!.id;
  const second = queue.request({ base64: 'source-B', mimeType: 'image/png' }, { ...region, x: 1 });
  const third = queue.request({ base64: 'source-C', mimeType: 'image/png' }, { ...region, y: 1 });

  expect(queue.size).toBe(3); expect(head!.base64).toBe('source-A'); expect(seen).toHaveLength(1);
  queue.complete('unknown', 'bad', ''); queue.complete(firstId, 'crop-A', '');
  expect(await first).toEqual({ base64: 'crop-A', mimeType: 'image/png' }); expect(queue.size).toBe(2); expect(head!.base64).toBe('source-B');
  queue.complete(firstId, 'late-A', ''); expect(queue.size).toBe(2);
  queue.complete(head!.id, 'crop-B', ''); expect(await second).toEqual({ base64: 'crop-B', mimeType: 'image/png' });
  expect(head!.base64).toBe('source-C'); expect(new Set(seen).size).toBe(3);
  const rejected = expect(third).rejects.toThrow('authority closed'); const stale = head!.id;

  queue.close(); await rejected;
  queue.complete(stale, 'late-C', ''); expect(queue.size).toBe(0); expect(head).toBeUndefined();
  await expect(queue.request({ base64: 'new', mimeType: 'image/png' }, region)).rejects.toThrow('authority closed');
});
