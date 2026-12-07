import { expect, test, vi } from 'vitest';
import { PiChat } from '../shared/pi-chat';
import { BrowserChat, ChatStorage, chatStorageId, type ChatCheckpoint } from '../hosted/pi-chat';
import type { PiBridge } from '../hosted/pi-transport';
import type { PublicS3Connection } from '../src/s3-protocol';
import type { PublicInferenceConnection } from '../src/inference-protocol';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
function fixture(pageSize = 100, sameTimestamp = false, response?: (body: any, count: number) => unknown) {
  const storage: PublicS3Connection = { id: crypto.randomUUID(), revision: crypto.randomUUID(), name: 'Storage', endpoint: 'https://s3.example/', bucket: 'chats', prefix: 'workspace/', region: 'us-east-1', addressing: 'path', allowRead: true, allowUpload: true, allowOverwrite: false, hostedGrants: [] };
  const inference: PublicInferenceConnection = { id: crypto.randomUUID(), revision: crypto.randomUUID(), name: 'Model', model: 'test-model', hostedGrants: [] };
  const objects = new Map<string, string>(), requests: { messages: { role: string; content: string }[] }[] = [];
  let failSave = false, failResults = false;
  let saves = 0;
  const listingRequests: string[] = [];
  const bridge: PiBridge = async request => {
    if (request.operation === 's3Checkpoint') {
      if (failSave) throw Error('Storage offline');
      const bytes = Uint8Array.from(atob(request.base64), character => character.charCodeAt(0)), hash = bytesToHex(sha256(bytes));
      if (failResults && JSON.parse(new TextDecoder().decode(bytes)).messages?.at(-1)?.role === 'toolResult') throw Error('Result checkpoint offline');
      const stamp = new Date(Date.UTC(2026, 10, 24) + (sameTimestamp ? 0 : ++saves)).toISOString().replace(/[:.]/g, '-');
      const key = `${storage.prefix}pi-sessions/${request.sessionId}/${stamp}-${crypto.randomUUID()}-${hash}.json`;
      objects.set(key, request.base64); return { key, sha256: hash } as never;
    }
    if (request.operation === 's3Read') {
      const base64 = objects.get(request.key)!;
      return { key: request.key, base64, size: atob(base64).length } as never;
    }
    if (request.operation === 'inferenceComplete') {
      const body = JSON.parse(request.body); requests.push(body);
      if (response) return response(body, requests.length) as never;
      return { choices: [{ finish_reason: 'stop', message: { content: `Reply ${requests.length}: Café 🌴` } }] } as never;
    }
    if (request.operation === 's3List') {
      listingRequests.push(request.continuationToken ?? '');
      const keys = [...objects.keys()].sort(), start = Number(request.continuationToken ?? 0), end = start + pageSize;
      return { objects: keys.slice(start, end).map(key => ({ key, size: 1 })), ...(end < keys.length ? { continuationToken: String(end) } : {}) } as never;
    }
    throw Error(`Unexpected operation ${request.operation}`);
  };
  return { storage, inference, bridge, objects, requests, listingRequests, setFailSave(value: boolean) { failSave = value; }, setFailResults(value: boolean) { failResults = value; } };
}
async function persisted(chat: PiChat) { await vi.waitFor(() => expect(chat.snapshot()).toMatchObject({ dirty: false, saving: false })); }


for (const [name, Chat] of [['shared core', PiChat], ['browser core subclass', BrowserChat]] as const) {
 test(`${name}: same checkpoint survives failed save/retry/restart without resending`, async () => {
  const f = fixture(), objects = new ChatStorage(f.bridge, f.storage), chat = new Chat(objects, f.inference, f.bridge);
  f.setFailSave(true);
  await chat.send('Accepted exactly once');
  await vi.waitFor(() => expect(chat.snapshot().saveError).toBe('Storage offline'));
  expect(chat.snapshot()).toMatchObject({ dirty: true, busy: false });
  f.setFailSave(false); await chat.retrySave(); await persisted(chat);
  expect(f.requests).toHaveLength(1);
  const row = (await objects.list()).chats[0];
  const checkpoint = await objects.read(row.sessionId, row.reference);
  expect(checkpoint).toMatchObject({ profile: 'pi-web-chat-1', schema_version: 2, phase: 'idle' });
  const restored = new Chat(objects, f.inference, f.bridge, { checkpoint, reference: row.reference });
  expect(f.requests).toHaveLength(1);
  await restored.send('Another turn'); await persisted(restored);
  expect(f.requests).toHaveLength(2);
  expect(restored.snapshot().messages.map(message => message.role)).toEqual(['user', 'assistant', 'user', 'assistant']);
 });
 test(`${name}: restore refuses another model and another storage`, async () => {
  const f = fixture(), objects = new ChatStorage(f.bridge, f.storage), chat = new Chat(objects, f.inference, f.bridge);
  await chat.send('Hello'); await persisted(chat);
  const checkpoint = await objects.read(chat.snapshot().sessionId!, chat.snapshot().reference!);
  expect(() => new Chat(objects, { ...f.inference, model: 'other' }, f.bridge, { checkpoint, reference: chat.snapshot().reference! })).toThrow('model');
  await expect(new ChatStorage(f.bridge, { ...f.storage, bucket: 'other' }).read(checkpoint.session_id, chat.snapshot().reference!)).rejects.toThrow('original storage');
 });
}
