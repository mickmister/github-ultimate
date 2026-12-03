import { afterEach, expect, test, vi } from 'vitest';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import { createMobileFetch } from '../src/mobile-fetch';
import { mobileS3Sign } from '../src/mobile-s3-sign';
import { S3Connections, type S3ConnectionRecord } from '../src/s3-connections';

const nativeRequire = createRequire(createRequire(resolve('mobile/package.json')).resolve('react-native/package.json'));
const polyfillSource = readFileSync(nativeRequire.resolve('whatwg-fetch'), 'utf8');
const exports: { Request?: typeof Request; Headers?: typeof Headers } = {};
// Node supplies Blob but not FileReader. Supply that platform leaf so the real
// Request can read UTF-8 string bodies through the same Blob path used on RN.
class FileReaderLeaf {
  result?: ArrayBuffer;
  onload?: () => void;
  onerror?: () => void;
  readAsArrayBuffer(blob: Blob) { void blob.arrayBuffer().then(value => { this.result = value; this.onload?.(); }, () => this.onerror?.()); }
}
// Load the very dependency used by React Native, rather than mimicking its cache
// behavior in a fake Request. Share typed-array constructors for body fidelity.
runInNewContext(polyfillSource, { exports, module: { exports }, ArrayBuffer, Uint8Array, DataView, URLSearchParams, AbortController, Symbol, Blob, FileReader: FileReaderLeaf, console });
const NativeRequest = exports.Request!, NativeHeaders = exports.Headers!;
const record: S3ConnectionRecord = { id: crypto.randomUUID(), revision: crypto.randomUUID(), name: 'R2', endpoint: 'https://account.r2.cloudflarestorage.com/', region: 'auto', bucket: 'chats', prefix: '', addressing: 'path', accessKeyId: 'private-access', secretAccessKey: 'private-secret', allowRead: true, allowUpload: true, allowOverwrite: false, hostedGrants: [{ origin: 'https://app.example', subpath: '/' }] };
afterEach(() => vi.unstubAllGlobals());
function nativeGlobals() { vi.stubGlobal('Request', NativeRequest); vi.stubGlobal('Headers', NativeHeaders); }

test('reproduces the real React Native cache-buster that caused R2 501', () => {
  const url = 'https://account.r2.cloudflarestorage.com/chats/?list-type=2';
  const broken = new NativeRequest(new NativeRequest(url), { cache: 'no-store' });
  expect(new URL(broken.url).searchParams.has('_')).toBe(true);
});

test.each(['no-store', 'no-cache', 'reload'] as const)('preserves the exact signed URL and authorization with cache=%s', async cache => {
  nativeGlobals();
  const url = new URL(record.endpoint + 'chats/?list-type=2&prefix=a%2Fb&encoding-type=url&_=intentional-signed-value');
  const signed = await mobileS3Sign(record, url, {});
  const authorization = signed.headers.get('authorization');
  const transport = vi.fn<typeof fetch>(async (input, init) => {
    expect(String(input)).toBe(signed.url);
    expect(new NativeHeaders(init?.headers).get('authorization')).toBe(authorization);
    expect(new NativeHeaders(init?.headers).get('cache-control')).toBe(cache === 'no-store' ? 'no-cache, no-store' : 'no-cache');
    expect(init?.cache).toBeUndefined();
    expect(init?.body).toBeUndefined();
    return new Response(null);
  });
  await createMobileFetch(transport)(signed, { cache, credentials: 'omit', redirect: 'error' });
  expect(transport).toHaveBeenCalledTimes(1);
});

test('the full S3 ListObjectsV2 path reaches native transport without an unsigned query parameter', async () => {
  nativeGlobals();
  const transport = vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(String(input));
    expect(url.searchParams.get('list-type')).toBe('2');
    expect(url.searchParams.has('_')).toBe(false);
    expect(init?.method).toBe('GET');
    expect(new NativeHeaders(init?.headers).get('authorization')).toContain('AWS4-HMAC-SHA256');
    return new Response('<ListBucketResult><IsTruncated>false</IsTruncated></ListBucketResult>');
  });
  const store = { all: async () => [record], get: async () => record, put: async () => {}, remove: async () => {} };
  const s3 = new S3Connections(store, createMobileFetch(transport), undefined, undefined, undefined, mobileS3Sign);
  expect(await s3.handleHosted('https://app.example/', { operation: 's3List', id: record.id, revision: record.revision })).toEqual({ objects: [] });
});

test('PUT preserves binary bytes, signed conditional headers and an existing signed cache policy', async () => {
  nativeGlobals();
  const bytes = new Uint8Array([0, 128, 255, 42]).buffer;
  const signed = await mobileS3Sign(record, new URL(record.endpoint + 'chats/probe.bin'), { method: 'PUT', body: bytes, headers: { 'if-none-match': '*', 'cache-control': 'private' } });
  const authorization = signed.headers.get('authorization'), controller = new AbortController();
  const transport = vi.fn<typeof fetch>(async (input, init) => {
    expect(String(input)).toBe(signed.url);
    expect(init?.method).toBe('PUT');
    expect(new Uint8Array(init?.body as ArrayBuffer)).toEqual(new Uint8Array(bytes));
    const headers = new NativeHeaders(init?.headers);
    expect(headers.get('authorization')).toBe(authorization);
    expect(headers.get('if-none-match')).toBe('*');
    expect(headers.get('cache-control')).toBe('private');
    expect(init?.signal).toBe(controller.signal);
    expect(init?.credentials).toBe('omit');
    expect(init?.redirect).toBe('error');
    return new Response(null);
  });
  await createMobileFetch(transport)(signed, { cache: 'no-store', credentials: 'omit', redirect: 'error', signal: controller.signal });
  expect(transport).toHaveBeenCalledTimes(1);
});

test('the shared adapter preserves inference JSON and returns the original streaming response', async () => {
  nativeGlobals();
  const body = JSON.stringify({ model: 'model-a', messages: [{ role: 'user', content: 'Hello 🌴' }], stream: true });
  const response = new Response('data: {"choices":[{"delta":{"content":"OK"}}]}\n\n', { headers: { 'content-type': 'text/event-stream' } });
  const transport = vi.fn<typeof fetch>(async (input, init) => {
    expect(String(input)).toBe('https://inference.example/v1/chat/completions');
    expect(init?.method).toBe('POST');
    expect(new TextDecoder().decode(init?.body as ArrayBuffer)).toBe(body);
    expect(new NativeHeaders(init?.headers).get('authorization')).toBe('Bearer private-token');
    expect(new NativeHeaders(init?.headers).get('content-type')).toBe('application/json');
    return response;
  });
  const received = await createMobileFetch(transport)('https://inference.example/v1/chat/completions', { method: 'POST', body, headers: { Authorization: 'Bearer private-token', 'Content-Type': 'application/json' }, cache: 'no-store' });
  expect(received).toBe(response);
  expect(await received.text()).toContain('"content":"OK"');
});

test('native HTTP observations contain only categorical timing/status metadata and exclude telemetry uploads', async () => {
  nativeGlobals();
  const observe = vi.fn(), transport = vi.fn<typeof fetch>(async () => new Response('private-provider-body', { status: 501 }));
  const fetcher = createMobileFetch(transport, observe);
  const signed = await mobileS3Sign(record, new URL(record.endpoint + 'chats/?list-type=2'), {});
  await fetcher(signed, { cache: 'no-store' });
  expect(observe).toHaveBeenCalledWith({ operation: 's3.list', method: 'GET', status: 501, durationMs: expect.any(Number) });
  expect(JSON.stringify(observe.mock.calls)).not.toMatch(/private|https|cloudflarestorage|Authorization/);
  observe.mockClear();
  const upload = await mobileS3Sign(record, new URL(record.endpoint + 'chats/telemetry/mobile/batch.parquet'), { method: 'PUT', body: new ArrayBuffer(0) });
  await fetcher(upload, { cache: 'no-store' });
  expect(observe).not.toHaveBeenCalled();
  await expect(createMobileFetch(transport, () => { throw Error('telemetry unavailable'); })(signed, { cache: 'no-store' })).resolves.toHaveProperty('status', 501);
});
