import { expect, test, vi } from 'vitest';
import { S3Connections, type S3ConnectionRecord } from '../src/s3-connections';
import { exactRangeBytes, rangeBounds, S3RangeBroker } from '../src/s3-range';

const document = 'https://app.test/approved/index.html';
const record: S3ConnectionRecord = { id: crypto.randomUUID(), revision: crypto.randomUUID(), name: 'test', endpoint: 'https://s3.test', bucket: 'test-bucket', prefix: 'index/', addressing: 'path', region: 'auto', accessKeyId: 'fixture', secretAccessKey: 'fixture', allowRead: true, allowUpload: false, allowOverwrite: false, hostedGrants: [{ origin: 'https://app.test', subpath: '/approved/' }] };

function setup(fetcher: typeof fetch = async () => new Response(new Uint8Array([1, 2]), { status: 206, headers: { 'Content-Range': 'bytes 0-1/10', 'Content-Length': '2' } })) {
  let saved = structuredClone(record), access = true;
  const broker = new S3Connections({ all: async () => [structuredClone(saved)], get: async () => structuredClone(saved), put: async r => { saved = r; }, remove: async () => {} }, fetcher, async () => access, undefined, () => crypto.randomUUID(), async (_, url, init) => new Request(url, init));
  const validate = async () => (await broker.handleRange(document, { operation: 's3ValidateRange', id: record.id, revision: record.revision }) as { generation: string }).generation;
  const request = (generation: string) => ({ operation: 's3ReadRange', id: record.id, revision: record.revision, generation, requestId: crypto.randomUUID(), key: 'index/db', start: 0, end: 2, expectedSize: 10 });

  return { broker, validate, request, revokeHost: () => { access = false; } };
}

test('exact total/status/encoding/body bounds; no whole-object fallback', async () => {
  for (const [status, headers, body] of [
    [200, {}, [1, 2]], [206, { 'Content-Range': 'bytes 0-1/11' }, [1, 2]],
    [206, { 'Content-Range': 'bytes 0-1/10', 'Content-Encoding': 'gzip' }, [1, 2]],
    [206, { 'Content-Range': 'bytes 0-1/10' }, [1]], [206, { 'Content-Range': 'bytes 0-1/10' }, [1, 2, 3]],
  ] as const) await expect(exactRangeBytes(new Response(new Uint8Array(body), { status, headers }), 0, 2, 10, new AbortController().signal)).rejects.toThrow();
  for (const tuple of [[0, 262145, 300000], [-1, 2, 10], [0, 2, 1], [NaN, 2, 10]]) expect(() => rangeBounds(...tuple as [number, number, number])).toThrow();
});
test('range is present at the injected native signing boundary', async () => {
  const { broker, validate, request } = setup(async (input, init) => {
    expect((input as Request).headers.get('Range')).toBe('bytes=0-1');
    expect(init?.signal).toBeInstanceOf(AbortSignal);

    return new Response(new Uint8Array([1, 2]), { status: 206, headers: { 'Content-Range': 'bytes 0-1/10' } });
  });

  await broker.handleRange(document, request(await validate()));
});
test('scoped grants, prefix, host access, generation and revoke/regrant', async () => {
  const { broker, validate, request, revokeHost } = setup(); const generation = await validate();

  expect(await broker.handleRange(document, request(generation))).toMatchObject({ base64: 'AQI=', generation });
  await expect(broker.handleRange('https://app.test/other/', request(generation))).rejects.toThrow();
  await expect(broker.handleRange(document, { ...request(generation), key: 'outside/db' })).rejects.toThrow();
  await expect(broker.handleRange(document, { ...request(generation), revision: crypto.randomUUID() })).rejects.toThrow();
  await broker.handle({ operation: 'revokeOrigin', id: record.id, origin: 'https://app.test', subpath: '/approved/' });
  await broker.handle({ operation: 'grantOrigin', id: record.id, origin: 'https://app.test', subpath: '/approved/' });
  expect(await validate()).not.toBe(generation);
  await expect(broker.handleRange(document, request(generation))).rejects.toThrow();
  revokeHost(); await expect(validate()).rejects.toThrow();
});
test('cancel bypasses serialized storage, releases admission, rejects late data; another document cannot cancel', async () => {
  const signals: AbortSignal[] = [];
  const { broker, validate, request } = setup(async (_, init) => { signals.push(init!.signal!);

    return new Promise<Response>(() => {}); });
  const generation = await validate(), a = request(generation), b = request(generation);
  const first = broker.handleRange(document, a); const rejected = expect(first).rejects.toThrow();
  const second = broker.handleRange(document, b); const rejected2 = expect(second).rejects.toThrow();

  await expect(broker.handleRange(document, request(generation))).rejects.toThrow('busy');
  await new Promise(resolve => setTimeout(resolve, 10));
  const cancel = { operation: 's3CancelRange', id: a.id, revision: a.revision, generation, requestId: a.requestId };

  await broker.handleRange('https://app.test/approved/other.html', cancel); expect(signals[0].aborted).toBe(false);
  await broker.handleRange(document, cancel); await rejected; expect(signals[0].aborted).toBe(true);
  broker.cancelRanges(); await rejected2;
});
test('stream abort and live host revocation never release results', async () => {
  let release!: () => void;
  const { broker, validate, request, revokeHost } = setup(async () => { await new Promise<void>(r => { release = r; });

    return new Response(new Uint8Array([1, 2]), { status: 206, headers: { 'Content-Range': 'bytes 0-1/10' } }); });
  const promise = broker.handleRange(document, request(await validate()));

  await new Promise(resolve => setTimeout(resolve, 10)); revokeHost(); release(); await expect(promise).rejects.toThrow();
  const controller = new AbortController();
  const bytes = exactRangeBytes(new Response(new ReadableStream({ pull() { return new Promise(() => {}); } }), { status: 206, headers: { 'Content-Range': 'bytes 0-1/10' } }), 0, 2, 10, controller.signal);

  controller.abort(); await expect(bytes).rejects.toThrow();
});

test('navigation during final awaited authorization rejects bytes', async () => {
  const generation = record.revision;
  let current = true, calls = 0, resume!: () => void, entered!: () => void;
  const paused = new Promise<void>(r => { entered = r; });
  const broker = new S3RangeBroker(async () => {
    if (++calls === 2) { entered(); await new Promise<void>(r => { resume = r; }); }

    return generation;
  }, async () => new Response(new Uint8Array([1, 2]), { status: 206, headers: { 'Content-Range': 'bytes 0-1/10' } }));
  const result = broker.handle(document, { operation: 's3ReadRange', id: record.id, revision: record.revision, generation, requestId: record.id, key: 'index/db', start: 0, end: 2, expectedSize: 10 }, () => current);
  const rejected = expect(result).rejects.toThrow();

  await paused; current = false; resume(); await rejected;
  expect(calls).toBe(2);
});
test('native startup and settings mutations use injected IDs without global crypto', async () => {
  let saved = structuredClone(record), ids = 0;

  vi.stubGlobal('crypto', undefined);

  try {
    const broker = new S3Connections({ all: async () => [saved], get: async () => saved, put: async r => { saved = r; }, remove: async () => {} }, undefined, undefined, undefined, () => `00000000-0000-4000-8000-${String(++ids).padStart(12, '0')}`);

    expect(await broker.handle({ operation: 'list' })).toHaveLength(1);
    await broker.handle({ operation: 'revokeOrigin', id: record.id, origin: 'https://app.test', subpath: '/approved/' });
    await broker.handle({ operation: 'grantOrigin', id: record.id, origin: 'https://app.test', subpath: '/approved/' });
    broker.cancelRanges();
    expect(ids).toBeGreaterThan(3);
    expect((await broker.handleRange(document, { operation: 's3ValidateRange', id: saved.id, revision: saved.revision }) as { generation: string }).generation).toMatch(/^00000000-/);
  } finally { vi.unstubAllGlobals(); }
});
