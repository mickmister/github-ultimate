import { describe, expect, it } from 'vitest';
import { DiscussionImageStore } from '../hosted/discussion-images';
import type { BoardBridge } from '../hosted/board-store';

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==';

function fixture() {
  const objects = new Map<string, { key: string; base64: string; size: number; contentType: string; etag: string }>();
  let member = true, active = true, denied = false;
  const operations: string[] = [];

  const bridge: BoardBridge = async request => {
    operations.push(request.operation);

    if (denied) throw Error('Access denied');

    if (request.operation === 's3ConditionalUpload') {
      expect(request.condition).toEqual({ absent: true }); expect(objects.has(request.key)).toBe(false);
      const value = { key: request.key, base64: request.base64, size: atob(request.base64).length, contentType: request.contentType, etag: '"immutable"' };

      objects.set(request.key, value);

      return { key: value.key, size: value.size, etag: value.etag };
    }

    if (request.operation === 's3Read') { const value = objects.get(request.key);

      if (!value) throw Error('Missing original');

      return JSON.parse(JSON.stringify(value)); }

    throw Error('Unexpected operation');
  };

  const store = new DiscussionImageStore(bridge, { id: crypto.randomUUID(), revision: crypto.randomUUID(), prefix: 'authorized/' }, () => active, async () => member);

  return { store, objects, operations, revoke: () => { active = false; }, replace: () => { member = false; }, deny: () => { denied = true; } };
}

describe('immutable exact-source storage', () => {
  it('stores in host-derived namespace, verifies receipt/readback, rejects replacement, source loss and changed bytes', async () => {
    const f = fixture();
    const source = await f.store.put({ boardId: crypto.randomUUID(), objectId: 'object', objectRevision: '1' }, { base64: png, mimeType: 'image/png' });
    const restored = JSON.parse(JSON.stringify(source));

    expect(await f.store.resolve(restored)).toEqual({ base64: png, mimeType: 'image/png' });
    const object = [...f.objects.values()][0];

    expect(object.key).toContain('authorized/discussion-boards/v1/');
    object.base64 = btoa('replacement'); await expect(f.store.resolve(restored)).rejects.toThrow('provenance');
    f.objects.clear(); await expect(f.store.resolve(restored)).rejects.toThrow('Missing original');
    f.replace(); await expect(f.store.resolve(restored)).rejects.toThrow('replaced');
    expect(f.operations).not.toContain('s3List');
  });
  it('denies revoked authorization and cancellation without replaying writes', async () => {
    const f = fixture(); const source = await f.store.put({ boardId: crypto.randomUUID(), objectId: 'object', objectRevision: '1' }, { base64: png, mimeType: 'image/png' });

    f.deny(); await expect(f.store.resolve(source)).rejects.toThrow('denied');
    f.revoke(); await expect(f.store.resolve(source)).rejects.toThrow('authority');
    const abort = new AbortController();

    abort.abort(); await expect(f.store.resolve(source, abort.signal)).rejects.toThrow();
    expect(f.operations.filter(op => op === 's3ConditionalUpload')).toHaveLength(1);
  });
});
