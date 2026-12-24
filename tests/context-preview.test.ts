import { expect, test } from 'vitest';
import { ContextPreview } from '../ui/src/review-pilot/context-preview';
import type { DiscussionBoard, BoardContext } from '../ui/src/chat/contracts';

const context: BoardContext = { boardId: 'board', objectId: 'image', objectRevision: '1', source: { imageId: 'image', revision: '1' }, region: { id: 'r', revision: '1', x: 1, y: 2, width: 3, height: 4 } };

test('production preview requests scoped crop and original, clears image→object and fences thread/revocation', async () => {
  let pixels: any; const calls: string[] = [];
  const owner = new ContextPreview(value => { pixels = value; });
  const board = { read: async (_context: BoardContext, variant: string) => { calls.push(variant);

      return { base64: variant, mimeType: 'image/png' }; } } as unknown as DiscussionBoard;

  await owner.show(board, context); expect(calls).toEqual(['original', 'crop']); expect(pixels.crop).toBe('data:image/png;base64,crop');
  await owner.show(board, { boardId: 'board', objectId: 'rectangle', objectRevision: '2' }); expect(pixels).toBeUndefined();
  let release!: (value: any) => void;
  const staleBoard = { read: () => new Promise(resolve => { release = resolve; }) } as unknown as DiscussionBoard;
  const stale = owner.show(staleBoard, context);

  await owner.show(board, { ...context, region: undefined });
  release({ base64: 'old-thread', mimeType: 'image/png' }); await stale; expect(pixels.original).toContain('original'); expect(pixels.crop).toBeUndefined();
  const revoked = owner.show(staleBoard, context);

  owner.clear(); release({ base64: 'revoked', mimeType: 'image/png' }); await revoked; expect(pixels).toBeUndefined();
  await owner.show({ read: async () => { throw Error('replaced source'); } } as unknown as DiscussionBoard, context); expect(pixels).toBeUndefined();
});
