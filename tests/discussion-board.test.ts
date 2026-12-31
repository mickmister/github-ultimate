import { describe, expect, it } from 'vitest';
import { DiscussionBoards } from '../hosted/discussion-board';
import { imageSourceIdentity } from '../ui/src/review-pilot/source-identity';
import type { BoardBridge } from '../hosted/board-store';
import type { PublicS3Connection } from '../src/s3-protocol';

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX1sAAAAASUVORK5CYII=';

function fixture() {
  const connection = { id: crypto.randomUUID(), revision: crypto.randomUUID(), prefix: 'allowed/', allowRead: true, allowUpload: true } as PublicS3Connection;
  const objects = new Map<string, { key: string; size: number; contentType: string; base64: string; etag: string }>();

  const bridge: BoardBridge = async request => {
    if (request.operation === 's3ConditionalUpload') {
      const object = { key: request.key, base64: request.base64, size: atob(request.base64).length, contentType: request.contentType, etag: '"fixture"' };

      objects.set(request.key, object);

      return { key: object.key, etag: object.etag, size: object.size };
    }

    if (request.operation === 's3Read') return JSON.parse(JSON.stringify(objects.get(request.key)));

    throw Error('Unadmitted operation');
  };

  const boards = new DiscussionBoards(bridge);

  return { connection, boards, objects, storage: connection.id + ':' + connection.revision };
}

describe('production board membership and scoped runtime registry', () => {
  it('portable exact refs reconstruct current authority only after matching scene and immutable digest validation', async () => {
    const f = fixture(), id = crypto.randomUUID();
    const old = f.boards.open(f.connection, 'device-old', id, async image => image);

    await old.update([{ objectId: 'one', objectRevision: '1' }]);
    const context = await old.add('one', '1', { base64: png, mimeType: 'image/png' });
    const sources = old.sources();

    old.close();
    const next = f.boards.open(f.connection, 'device-new', id, async image => image);

    await next.update([{ objectId: 'one', objectRevision: '1' }]); await next.restore(sources);
    const access = f.boards.access(f.storage)!;
    const admission = { scope: 'device-old', contexts: [context] };

    expect((await access.reauthorize!(admission)).scope).toBe('device-new');
    const object = [...f.objects.values()][0];

    object.base64 = btoa('wrong immutable bytes');
    await expect(access.reauthorize!(admission)).rejects.toThrow();
    object.base64 = png;
    await next.update([]); await next.restore(sources);
    await expect(access.reauthorize!(admission)).rejects.toThrow();
    next.close();
  });
  it('resolves immutable originals and crop through current membership, never cached after deletion/replacement', async () => {
    const f = fixture(); let crops = 0;
    const boardId = crypto.randomUUID();
    const board = f.boards.open(f.connection, 'scope', boardId, async image => { crops++;

      return image; });

    await board.update([{ objectId: 'one', objectRevision: '1' }, { objectId: 'two', objectRevision: '2' }]);
    const first = await board.add('one', '1', { base64: png, mimeType: 'image/png' });
    const second = await board.add('two', '2', { base64: png, mimeType: 'image/png' });
    const access = f.boards.access(f.storage)!;

    expect(f.boards.access('other-storage')).toBeUndefined();
    expect(await access.read(first, 'original')).toEqual({ base64: png, mimeType: 'image/png' });
    await access.read({ ...first, region: { id: 'region', revision: '1', x: 0, y: 0, width: 1, height: 1 } }, 'crop'); expect(crops).toBe(1);
    await board.update([{ objectId: 'two', objectRevision: 'changed' }]);
    await expect(access.read(first, 'original')).rejects.toThrow('unavailable');
    await expect(access.read(second, 'original')).rejects.toThrow('unavailable');
    await expect(board.add('one', '1', { base64: png, mimeType: 'image/png' })).rejects.toThrow('changed');
    expect(f.objects.size).toBe(2);
    board.close(); expect(access.current()).toBe(false);
    await expect(access.read(first, 'original')).rejects.toThrow('not open');
  });
  it('uses serialized content membership across pose updates, revoking real replacement and source loss', async () => {
    const f = fixture();
    const board = f.boards.open(f.connection, 'scope', crypto.randomUUID(), async image => image);
    const file = { dataURL: `data:image/png;base64,${png}`, mimeType: 'image/png' };
    const revision = imageSourceIdentity(file);

    await board.update([{ objectId: 'one', objectRevision: revision }]);
    const original = await board.add('one', revision, { base64: png, mimeType: 'image/png' });
    const region = { ...original, region: { id: 'crop', revision: '1', x: 0, y: 0, width: 1, height: 1 } };
    const access = f.boards.access(f.storage)!;

    for (const pose of [{ x: 20 }, { width: 80, height: 80 }, { angle: 0.5 }, { crop: { x: 1 } }]) {
      await board.update([{ objectId: 'one', objectRevision: imageSourceIdentity(JSON.parse(JSON.stringify({ ...file, ...pose }))) }]);
      expect((await access.read(region, 'crop')).base64).toBe(png);
    }

    await board.update([{ objectId: 'one', objectRevision: imageSourceIdentity({ ...file, dataURL: file.dataURL + 'changed' }) }]);
    await expect(access.read(region, 'crop')).rejects.toThrow('unavailable');
    await board.update([{ objectId: 'one', objectRevision: revision }]);
    const readded = await board.add('one', revision, { base64: png, mimeType: 'image/png' });

    await board.update([{ objectId: 'one', objectRevision: imageSourceIdentity(undefined) }]);
    await expect(access.read(readded, 'original')).rejects.toThrow('unavailable');
    board.close();
  });
  it('closing/reopening a board revokes old authority and cannot substitute replacement sources', async () => {
    const f = fixture(), boardId = crypto.randomUUID();
    const original = f.boards.open(f.connection, 'old', boardId, async image => image);

    await original.update([{ objectId: 'one', objectRevision: '1' }]);
    const ref = await original.add('one', '1', { base64: png, mimeType: 'image/png' });
    const oldAccess = f.boards.access(f.storage)!;
    const next = f.boards.open(f.connection, 'new', boardId, async image => image);

    await next.update([{ objectId: 'one', objectRevision: '1' }]);
    await next.add('one', '1', { base64: png, mimeType: 'image/png' });
    expect(oldAccess.current()).toBe(false);
    await expect(oldAccess.read(ref, 'original')).rejects.toThrow('not open');
    await expect(f.boards.access(f.storage)!.read(ref, 'original')).rejects.toThrow('provenance changed');
    next.close();
  });
});
