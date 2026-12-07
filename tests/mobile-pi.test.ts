import { expect, test } from 'vitest';
import { AwsClient } from 'aws4fetch';
import { z } from 'zod';
import { mobileS3Sign } from '../src/mobile-s3-sign';
import { MobilePiStore } from '../src/mobile-pi-store';
import { MobilePi } from '../src/mobile-pi';
import { mobilePiRequest } from '../src/mobile-pi-client';
import { S3Connections, type S3ConnectionRecord } from '../src/s3-connections';
import { InferenceConnections, type InferenceRecord } from '../src/inference-connections';
import { utf8Bytes } from '../src/utf8';
import { PiTelemetry } from '../hosted/pi-telemetry';
import { deploymentScope, bookmarkTarget } from '../src/mobile-settings';
import { grantForEntry } from '../src/mobile-protocol';
import { parquetReadObjects } from 'hyparquet';

const s3: S3ConnectionRecord = { id: crypto.randomUUID(), revision: crypto.randomUUID(), name: 'S3', endpoint: 'https://s3.example/', bucket: 'chats', prefix: '', region: 'us-east-1', addressing: 'path', allowRead: true, allowUpload: true, allowOverwrite: false, accessKeyId: 'private-key', secretAccessKey: 'private-secret', sessionToken: 'private-token', hostedGrants: [{ origin: 'https://agent.example', subpath: '/pi-web/' }] };
test.each(['https://agent.example', 'https://agent.example/apps'])('bookmarked apps share native inference and S3 grants within %s', async scope => {
  const scopeURL = deploymentScope(scope), grant = grantForEntry(scopeURL);
  const inference: InferenceRecord = { id: crypto.randomUUID(), revision: crypto.randomUUID(), name: 'Shared inference', model: 'model', url: 'https://inference.example/v1/chat/completions', headers: [], hostedGrants: [grant] };
  const storage = { ...s3, hostedGrants: [grant] };
  const service = new MobilePi(new S3Connections({ all: async () => [storage], get: async () => storage, put: async () => {}, remove: async () => {} }),
    new InferenceConnections({ all: async () => [inference], get: async () => inference, put: async () => {}, remove: async () => {} }));
  for (const path of ['one/#/chat', 'two/?workspace=other#/chat']) {
    const url = bookmarkTarget(scopeURL, scopeURL + path);
    expect(await service.hosted(url, { operation: 'inferenceConnections' }, () => true)).toMatchObject([{ id: inference.id }]);
    expect(await service.hosted(url, { operation: 's3Connections' }, () => true)).toMatchObject([{ id: storage.id }]);
    service.clear();
  }
  expect(await service.hosted('https://elsewhere.example/', { operation: 'inferenceConnections' }, () => true)).toEqual([]);
  if (grant.subpath !== '/') expect(await service.hosted('https://agent.example/apps-other/', { operation: 'inferenceConnections' }, () => true)).toEqual([]);
});
test.each(['GET', 'PUT'])('native SigV4 %s agrees with the existing WebCrypto signer, including encoded keys and versions', async method => {
  const now = new Date('2026-11-23T20:00:00Z'), url = new URL('https://s3.example/chats/a%20b/%E2%98%83%25.json?versionId=v%2B1&prefix=a%2Fb');
  const init: RequestInit = { method, headers: { 'x-amz-date': '20261123T200000Z', 'Content-Type': 'application/json', 'If-None-Match': '*' }, ...(method === 'PUT' ? { body: new TextEncoder().encode('Café 🌴').buffer } : {}) };
  const native = await mobileS3Sign(s3, url, init, now);
  const expectedHeaders = new Headers(init.headers); expectedHeaders.set('x-amz-content-sha256', native.headers.get('x-amz-content-sha256')!);
  const standard = await new AwsClient({ accessKeyId: s3.accessKeyId, secretAccessKey: s3.secretAccessKey, sessionToken: s3.sessionToken, region: s3.region, service: 's3', retries: 0 }).sign(url, { ...init, headers: expectedHeaders, aws: { allHeaders: true, datetime: '20261123T200000Z' } });
  expect(native.headers.get('Authorization')).toBe(standard.headers.get('Authorization'));
  expect(await native.text()).toBe(await standard.text());
});

test('native credentials survive restart in secure chunks and never enter metadata', async () => {
  const values = new Map<string, string>(), secrets = new Map<string, string>();
  const metadata = { async getItem(key: string) { return values.get(key) ?? null; }, async setItem(key: string, value: string) { values.set(key, value); } };
  const vault = { async getItem(key: string) { return secrets.get(key) ?? null; }, async setItem(key: string, value: string) { expect(utf8Bytes(value)).toBeLessThanOrEqual(1600); secrets.set(key, value); }, async removeItem(key: string) { secrets.delete(key); } };
  const schema = z.object({ id: z.string().uuid(), name: z.string(), token: z.string() }).strict(), id = crypto.randomUUID();
  const store = new MobilePiStore('inference', metadata, vault, () => crypto.randomUUID(), schema, ['token']);
  const record = { id, name: 'Public name', token: 'private 🌴'.repeat(800) };
  await store.put(record); expect([...values.values()].join()).not.toContain('private'); expect(secrets.size).toBeGreaterThan(1);
  expect(await new MobilePiStore('inference', metadata, vault, () => crypto.randomUUID(), schema, ['token']).get(id)).toEqual(record);
  await store.remove(id); expect(secrets.size).toBe(0);
});

test('native Pi chunks a large S3 response without changing the native frame limit and rejects changed documents', async () => {
  const source = 'https://agent.example/pi-web/', content = 'Café 🌴'.repeat(2000);
  const records = { async all() { return [s3]; }, async get() { return s3; }, async put() {}, async remove() {} };
  const service = new MobilePi(new S3Connections(records, async () => new Response(content), undefined, undefined, undefined, async (_record, url, init) => new Request(url, init)), new InferenceConnections({ async all() { return []; }, async get() { return undefined; }, async put() {}, async remove() {} }));
  let current = true;
  const client = { async request(method: string, params: Record<string, unknown>) {
    expect(utf8Bytes(JSON.stringify({ jsonrpc: '2.0', id: 'id', method, params }))).toBeLessThan(16 * 1024);
    const result = await service.handle(source, params, () => current);
    expect(utf8Bytes(JSON.stringify(result))).toBeLessThan(16 * 1024); return result;
  } };
  const object = await mobilePiRequest<{ base64: string }>(client, { operation: 's3Read', id: s3.id, revision: s3.revision, key: 'chat.json' }, 30000);
  expect(Buffer.from(object.base64, 'base64').toString()).toBe(content);
  const transferId = crypto.randomUUID(); await service.handle(source, { phase: 'begin', transferId, bytes: 10 }, () => current);
  current = false; service.clear();
  await expect(service.handle(source, { phase: 'chunk', transferId, index: 0, text: '1234567890' }, () => current)).rejects.toThrow('document changed');
});

test('native Pi transfers bounded OTLP traces to the scoped S3 broker and retains document grants', async () => {
  const source = 'https://agent.example/pi-web/', record = structuredClone(s3), writes: Request[] = [];
  const records = { async all() { return [record]; }, async get() { return record; }, async put() {}, async remove() {} };
  const service = new MobilePi(new S3Connections(records, async input => { writes.push(input as Request); return new Response(null); }, undefined, undefined, undefined, async (_record, url, init) => new Request(url, init)), new InferenceConnections({ async all() { return []; }, async get() { return undefined; }, async put() {}, async remove() {} }));
  const frames: number[] = [];
  const client = { async request(_method: string, params: Record<string, unknown>) { frames.push(utf8Bytes(JSON.stringify(params))); return service.handle(source, params, () => true); } };
  const sessionId = crypto.randomUUID(), trace = new PiTelemetry(sessionId, crypto.randomUUID());
  for (let i = 0; i < 100; i++) await trace.measure('capability', 'workspace_files', async () => {});
  const body = JSON.stringify(trace.data('success'));
  expect(utf8Bytes(body)).toBeGreaterThan(16000);
  const request = { operation: 's3PiTelemetry' as const, id: record.id, revision: record.revision, sessionId, base64: btoa(body) };
  const receipt = await mobilePiRequest<{ key: string }>(client, request, 30000);
  expect(receipt.key).toContain('/' + sessionId + '/'); expect(receipt.key).toMatch(/\.parquet$/);
  const rows = await parquetReadObjects({ file: await writes[0].arrayBuffer() });
  expect(rows).toHaveLength(101); expect(rows[0]).toMatchObject({ name: 'pi.agent.invocation', trace_id: trace.traceId });
  expect(Math.max(...frames)).toBeLessThan(16 * 1024);
  record.hostedGrants = [];
  await expect(mobilePiRequest(client, request, 30000)).rejects.toThrow('not approved');
  expect(writes).toHaveLength(1);
  await expect(service.hosted(source, { operation: 's3Upload', id: record.id, revision: record.revision, key: 'anything', base64: '' }, () => true)).rejects.toThrow('checkpoint');
});

test('trusted native service discovers existing identities without adding or changing hosted grants', async () => {
  const record: InferenceRecord = { id: crypto.randomUUID(), revision: crypto.randomUUID(), name: 'Existing native', model: 'configured', url: 'https://inference.example/chat/completions', headers: [{ name: 'Authorization', value: 'private' }], hostedGrants: [] };
  const service = new InferenceConnections({ all: async () => [record], get: async () => record, put: async () => { throw Error('Must not mutate grants'); }, remove: async () => {} });
  const publicRecords = await service.handleNative({ operation: 'inferenceConnections' });
  expect(publicRecords).toMatchObject([{ id: record.id, revision: record.revision, hostedGrants: [] }]);
  expect(JSON.stringify(publicRecords)).not.toContain('private');
  expect(await service.handleHosted('https://unapproved.example/', { operation: 'inferenceConnections' })).toEqual([]);
  await expect(service.handleNative({ operation: 'inferenceComplete', id: record.id, revision: crypto.randomUUID(), requestId: crypto.randomUUID(), body: '{}' })).rejects.toThrow('access changed');
  const storage = new S3Connections({ all: async () => [{ ...s3, hostedGrants: [] }], get: async () => s3, put: async () => { throw Error('Must not mutate grants'); }, remove: async () => {} });
  expect(await storage.handleNative({ operation: 's3Connections' })).toMatchObject([{ id: s3.id, revision: s3.revision, hostedGrants: [] }]);
  expect(await storage.handleHosted('https://unapproved.example/', { operation: 's3Connections' })).toEqual([]);
});
