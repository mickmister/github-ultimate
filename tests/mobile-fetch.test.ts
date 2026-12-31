import { afterEach, expect, test, vi } from 'vitest';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import { createMobileFetch } from '../src/mobile-fetch';
import { mobileS3Sign } from '../src/mobile-s3-sign';
import { S3Connections, type S3ConnectionRecord } from '../src/s3-connections';
import { Connections, type ConnectionRecord, type PublicConnection } from '../src/connections';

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
    expect(init?.body).toBe(body);
    expect(new NativeHeaders(init?.headers).get('authorization')).toBe('Bearer private-token');
    expect(new NativeHeaders(init?.headers).get('content-type')).toBe('application/json');

    return response;
  });
  const received = await createMobileFetch(transport)('https://inference.example/v1/chat/completions', { method: 'POST', body, headers: { Authorization: 'Bearer private-token', 'Content-Type': 'application/json' }, cache: 'no-store' });

  expect(received).toBe(response);
  expect(await received.text()).toContain('"content":"OK"');
});

test('native GitHub device sign-in and refresh retain form strings through the shared adapter', async () => {
  nativeGlobals();
  const records = new Map<string, ConnectionRecord>();
  const store = {
    all: async () => [...records.values()], get: async (id: string) => records.get(id),
    put: async (record: ConnectionRecord) => { records.set(record.id, structuredClone(record)); },
    remove: async (id: string) => { records.delete(id); },
  };
  let now = Date.now();
  const forms: Record<string, string>[] = [];
  const transport = vi.fn<typeof fetch>(async (input, init) => {
    if (String(input) === 'https://api.github.com/user') {
      expect(new NativeHeaders(init?.headers).get('authorization')).toBe('Bearer access-initial');

      return Response.json({ login: 'test-user', id: 1 });
    }

    expect(init?.method).toBe('POST');
    expect(new NativeHeaders(init?.headers).get('content-type')).toBe('application/x-www-form-urlencoded');
    // Exercise the Expo string-body contract, not Node's ability to decode bytes.
    expect(typeof init?.body).toBe('string');
    const form = Object.fromEntries(new URLSearchParams(init?.body as string));

    forms.push(form);

    if (String(input) === 'https://github.com/login/device/code') {
      return Response.json({ device_code: 'device+code/=', user_code: 'ABCD-EFGH', verification_uri: 'https://github.com/login/device', expires_in: 900, interval: 5 });
    }

    expect(String(input)).toBe('https://github.com/login/oauth/access_token');
    const refreshed = form.grant_type === 'refresh_token';

    return Response.json({ access_token: refreshed ? 'access-rotated' : 'access-initial', refresh_token: refreshed ? 'refresh-rotated' : 'refresh+token/=', token_type: 'bearer', expires_in: 28800, refresh_token_expires_in: 15897600 });
  });
  const broker = new Connections(store, createMobileFetch(transport, undefined, 'github'), () => now);
  const connection = await broker.handle({ operation: 'add', name: 'GitHub', appId: 123, clientId: 'test-client' }) as PublicConnection;

  await broker.handle({ operation: 'start', id: connection.id });
  now += 5000;
  const signedIn = await broker.handle({ operation: 'poll', id: connection.id }) as PublicConnection;

  expect(signedIn.connected).toBe(true);
  expect(signedIn.pending).toBeUndefined();
  await broker.handle({ operation: 'refresh', id: connection.id });
  expect(forms).toEqual([
    { client_id: 'test-client', scope: 'offline_access' },
    { client_id: 'test-client', device_code: 'device+code/=', grant_type: 'urn:ietf:params:oauth:grant-type:device_code' },
    { client_id: 'test-client', refresh_token: 'refresh+token/=', grant_type: 'refresh_token' },
  ]);
  expect(records.get(connection.id)?.tokens?.refreshToken).toBe('refresh-rotated');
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
