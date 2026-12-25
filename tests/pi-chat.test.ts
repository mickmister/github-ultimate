import { expect, test, vi } from 'vitest';
import { ConversationController } from '../ui/src/chat/controller';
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

      objects.set(key, request.base64);

      return { key, sha256: hash } as never;
    }

    if (request.operation === 's3Read') {
      const base64 = objects.get(request.key)!;

      return { key: request.key, base64, size: atob(base64).length } as never;
    }

    if (request.operation === 'inferenceComplete') {
      const body = JSON.parse(request.body);

      requests.push(body);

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

async function persisted(chat: BrowserChat) { await vi.waitFor(() => expect(chat.snapshot()).toMatchObject({ dirty: false, saving: false })); }

test('discussion admission fences existing workflow sessions, sends SDK images, checkpoints references and restores unavailable source explicitly', async () => {
  const f = fixture();

  f.inference.transport = 'http-stream-v1'; f.inference.imageInput = true;
  const payloads: any[] = []; let available = true;
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==';

  const bridge: PiBridge = async request => {
    if (request.operation === 'inferenceOpen') {
      const body = JSON.parse(request.body);

      payloads.push(body);
      const delta = payloads.length === 1 ? { tool_calls: [{ index: 0, id: 'read', type: 'function', function: { name: 'discussion_image', arguments: '{"index":"0","variant":"original"}' } }] } : { content: 'Read result' };
      const chunk = { id: 'response', choices: [{ index: 0, delta, finish_reason: payloads.length === 1 ? 'tool_calls' : 'stop' }] };

      return { status: 200, headers: { 'content-type': 'text/event-stream' }, body: `data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n` } as never;
    }

    return f.bridge(request);
  };

  const access = () => ({ scope: 'scope', current: () => true, read: async () => { if (!available) throw Error('Original lost');

      return { base64: png, mimeType: 'image/png' as const }; } });
  const store = new ChatStorage(bridge, f.storage);
  const workflowTools = vi.fn(() => []);
  const chat = new BrowserChat(store, f.inference, bridge, undefined, undefined, bridge, { workflowTools, discussionAccess: access });
  const context = { boardId: 'board', objectId: 'object', objectRevision: '1', source: { imageId: 'image', revision: '1' } };

  await chat.send('Inspect this original', { scope: 'scope', contexts: [context] }); await persisted(chat);
  expect(payloads).toHaveLength(2);
  expect(payloads[0].tools.map((tool: any) => tool.function.name)).toEqual(['discussion_context', 'discussion_image']);
  expect(JSON.stringify(payloads[1])).toContain(`data:image/png;base64,${png}`);
  await chat.send('Follow up on the same admitted source without a new composite draft'); await persisted(chat);
  expect(JSON.stringify(payloads.at(-1))).toContain(`data:image/png;base64,${png}`);
  expect(payloads.at(-1).tools.map((tool: any) => tool.function.name)).toEqual(['discussion_context', 'discussion_image']);
  const nextContext = { ...context, objectId: 'different-object' };

  await chat.send('Admit a different current context', { scope: 'scope', contexts: [nextContext] }); await persisted(chat);
  expect(JSON.stringify(payloads.at(-1))).toContain(`data:image/png;base64,${png}`);
  const reference = chat.snapshot().reference!;
  const checkpoint = await store.read(chat.snapshot().sessionId!, reference);

  expect(JSON.stringify(checkpoint)).not.toContain(png); expect(checkpoint.discussion?.contexts).toEqual([nextContext]);
  expect(checkpoint.discussionHistory?.contexts).toEqual([context, nextContext]);
  const authorizedRestore = new BrowserChat(store, f.inference, bridge, { checkpoint: JSON.parse(JSON.stringify(checkpoint)), reference }, undefined, bridge, { discussionAccess: access });

  await authorizedRestore.send('Historical pixels after reference-only restore'); await persisted(authorizedRestore);
  expect(JSON.stringify(payloads.at(-1))).toContain(`data:image/png;base64,${png}`);
  available = false;
  const restored = new BrowserChat(store, f.inference, bridge, { checkpoint: JSON.parse(JSON.stringify(checkpoint)), reference }, undefined, bridge, { workflowTools, discussionAccess: access });

  workflowTools.mockClear();
  await restored.send('Inspect again', { scope: 'scope', contexts: [context] });
  expect(workflowTools).not.toHaveBeenCalled();
  expect(JSON.stringify(payloads.at(-1))).toContain('Original lost'); expect(JSON.stringify(payloads.at(-1))).not.toContain(png);
  await persisted(restored);
  const unavailable = new BrowserChat(store, f.inference, bridge, { checkpoint, reference }, undefined, bridge, { workflowTools });

  workflowTools.mockClear(); await unavailable.send('Continue discussion');
  expect(workflowTools).not.toHaveBeenCalled(); expect(JSON.stringify(payloads.at(-1))).toContain('unavailable until');
  expect(payloads.at(-1).tools ?? []).toEqual([]); await persisted(unavailable);
});

test('v3 controller admits real workspace turns, stops/continues, restores pending and isolates workspace switches', async () => {
  const f = fixture(), store = new ChatStorage(f.bridge, f.storage);
  let selected = { repository: 'owner/repo', workspace: 'main' };
  const options = { workspace: () => selected, prepareSources: async () => [] };
  const data = new Map<string, string>();
  const persistence = { getItem: (key: string) => data.get(key) || null, setItem: (key: string, value: string) => { data.set(key, value); }, removeItem: (key: string) => { data.delete(key); } };
  const controller = new ConversationController(persistence, workspace => { selected = workspace; });
  const runtime = {
    protocolVersion: 2 as const, connections: async () => ({ inference: [f.inference], storage: [f.storage] }), storageId: () => chatStorageId(f.storage), list: () => store.list(),
    create: (_i: unknown, _s: unknown, workspace?: typeof selected) => new BrowserChat(store, f.inference, f.bridge, undefined, workspace, f.bridge, options),
    restore: async (_i: unknown, _s: unknown, id: string, reference: string) => new BrowserChat(store, f.inference, f.bridge, { checkpoint: await store.read(id, reference), reference }, undefined, f.bridge, options),
  };

  await controller.start(runtime); await controller.selectConnections(f.inference, f.storage, selected); controller.create();
  controller.setDraft('Actual workspace admission'); expect(controller.send()).toBe(true);
  await vi.waitFor(() => expect(f.requests).toHaveLength(1));
  await vi.waitFor(() => expect(controller.current()?.snapshot).toMatchObject({ busy: false, dirty: false }));
  await vi.waitFor(() => expect(controller.current()?.validation).toBe('valid'));
  const first = controller.current()!.chat;

  expect((await store.list()).chats[0].workspace).toEqual(selected);
  const handle = controller.current()!.handle as BrowserChat;
  const checkpoint = await store.read(first.sessionId, handle.snapshot().reference!);
  const pending = { ...checkpoint, phase: 'pending' as const };
  const reference = await store.save(pending);

  controller.dispose();
  const other = new ConversationController(persistence, workspace => { selected = workspace; });

  await other.start(runtime); await vi.waitFor(() => expect(other.current()?.snapshot?.phase).toBe('interrupted'));
  other.setDraft('Keep next prompt'); expect(other.send()).toBe(false); expect(other.current()!.draft).toBe('Keep next prompt');
  expect(other.continue()).toBe(true); await vi.waitFor(() => expect(f.requests).toHaveLength(2));
  await vi.waitFor(() => expect(other.current()?.snapshot).toMatchObject({ busy: false, phase: 'idle' })); expect(other.current()!.draft).toBe('Keep next prompt');
  // Stop during actual source admission, then explicitly Continue without losing the draft.
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const stopped = new BrowserChat(store, f.inference, f.bridge, { checkpoint, reference }, undefined, f.bridge, { workspace: () => selected, prepareSources: async () => { await gate;

      return []; } });
  const turn = stopped.send('Stop this turn');

  stopped.stop(); release(); await turn;
  expect(stopped.snapshot().phase).toBe('interrupted'); await expect(stopped.send('incompatible')).rejects.toThrow('interrupted');
  await stopped.send(); expect(stopped.snapshot().phase).toBe('idle');
  const active = other.current()!.handle!; const retry = vi.spyOn(active, 'retrySave');

  runtime.list = async () => ({ chats: [] }); await other.refreshCatalog();
  expect(other.current()?.validation).toBe('missing'); expect(other.current()?.handle).toBeUndefined();
  expect(other.send()).toBe(false); await other.retrySave(); expect(retry).not.toHaveBeenCalled();
  await other.selectConnections(f.inference, f.storage, { repository: 'owner/repo', workspace: 'elsewhere' }); expect(other.current()).toBeUndefined(); expect(other.catalog).toHaveLength(0);
  other.dispose();
});

test('native-capable controller creates, sends, reads and restores workspace-free canonical chat with foreground-only requests', async () => {
  const f = fixture(), store = new ChatStorage(f.bridge, f.storage);
  const data = new Map<string, string>();
  const persistence = { getItem: (key: string) => data.get(key) || null, setItem: (key: string, value: string) => { data.set(key, value); }, removeItem: (key: string) => { data.delete(key); } };
  const options = { foregroundOnly: true };
  const runtime = {
    protocolVersion: 2 as const, workspaceFreeChat: true, connections: async () => ({ inference: [f.inference], storage: [f.storage] }), storageId: () => chatStorageId(f.storage), list: () => store.list(),
    create: () => new BrowserChat(store, f.inference, f.bridge, undefined, undefined, f.bridge, options),
    restore: async (_i: unknown, _s: unknown, id: string, reference: string) => new BrowserChat(store, f.inference, f.bridge, { checkpoint: await store.read(id, reference), reference }, undefined, f.bridge, options),
  };
  const c = new ConversationController(persistence);

  await c.start(runtime); await c.selectConnections(f.inference, f.storage); c.create();
  expect(c.current()).toBeDefined(); expect(c.workspace).toBeUndefined();
  c.setDraft('Standalone'); expect(c.send()).toBe(true);
  await vi.waitFor(() => expect(c.current()?.snapshot).toMatchObject({ busy: false, dirty: false }));
  await vi.waitFor(() => expect(c.current()?.validation).toBe('valid'));
  const saved = c.current()!.chat;

  expect((await store.list()).chats.find(c => c.sessionId === saved.sessionId)?.workspace).toBeUndefined();
  expect((await store.read(saved.sessionId, saved.reference)).messages).toHaveLength(2);
  const prompts = f.requests[0].messages.filter(m => m.role === 'system').map(m => m.content).join('\n');

  expect(prompts).toContain('native foreground chat'); expect(prompts).not.toMatch(/Use codemode|discover and launch|Discover the selected workspace/);
  expect((f.requests[0] as any).tools || []).toHaveLength(0);
  c.setDraft('Retained standalone draft'); c.dispose();
  const restored = new ConversationController(persistence);

  await restored.start(runtime);
  await vi.waitFor(() => expect(restored.current()?.snapshot?.messages).toHaveLength(2));
  expect(restored.current()?.draft).toBe('Retained standalone draft'); expect(restored.canSend()).toBe(true); expect(f.requests).toHaveLength(1);
  // Workspace-bearing canonical records are never admitted to standalone scope.
  const originalList = runtime.list;

  runtime.list = async () => ({ chats: [{ ...saved, sessionId: 'foreign', workspace: { repository: 'owner/repo', workspace: 'other' } }, ...(await originalList()).chats] });
  await restored.refreshCatalog(); expect(restored.catalog.map(c => c.sessionId)).not.toContain('foreign'); restored.dispose();
  const browser = new ConversationController(persistence);

  await browser.start({ ...runtime, workspaceFreeChat: false });
  await browser.selectConnections(f.inference, f.storage); browser.create(); expect(browser.storage).toBeUndefined(); expect(browser.current()).toBeUndefined(); browser.dispose();
});

test('chat retains durable turn history and restores with new device-local connection IDs', async () => {
  const f = fixture(), store = new ChatStorage(f.bridge, f.storage), chat = new BrowserChat(store, f.inference, f.bridge);

  await chat.retrySave(); await chat.send('Hello'); await persisted(chat);
  expect(chat.snapshot().dirty).toBe(false);
  const saved = await store.read(chat.snapshot().sessionId!, chat.snapshot().reference!);

  expect(saved.messages.map(message => message.role)).toEqual(['user', 'assistant']);
  const otherStore = new ChatStorage(f.bridge, { ...f.storage, id: crypto.randomUUID(), revision: crypto.randomUUID() });
  const other = new BrowserChat(otherStore, { ...f.inference, id: crypto.randomUUID(), revision: crypto.randomUUID() }, f.bridge, { checkpoint: await otherStore.read(saved.session_id, chat.snapshot().reference!), reference: chat.snapshot().reference! });

  expect(f.requests).toHaveLength(1);
  await other.send('Continue'); await persisted(other);
  expect(f.requests[1].messages).toContainEqual({ role: 'assistant', content: 'Reply 1: Café 🌴' });
  expect((await otherStore.read(saved.session_id, other.snapshot().reference!)).messages).toHaveLength(4);
});

test('slow S3 does not block completion or another turn, and pending snapshots coalesce in order', async () => {
  const f = fixture(), store = new ChatStorage(f.bridge, f.storage), chat = new BrowserChat(store, f.inference, f.bridge);

  await chat.retrySave();
  const originalSave = store.save.bind(store); let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let frozen: ChatCheckpoint | undefined;

  vi.spyOn(store, 'save').mockImplementation(async checkpoint => {
    if (!frozen) { frozen = checkpoint; await gate; }

    return originalSave(checkpoint);
  });
  const turn = chat.send('Start model work while storage is slow');

  await turn;
  expect(chat.snapshot()).toMatchObject({ busy: false, saving: true, working: false, dirty: true, phase: 'idle' });
  expect(frozen?.messages.map(message => message.role)).toEqual(['user']);
  expect(frozen?.phase).toBe('pending');
  await chat.send('Another turn before S3 finishes');
  expect(f.requests).toHaveLength(2);
  expect(store.save).toHaveBeenCalledTimes(1);
  release(); await persisted(chat);
  expect(store.save).toHaveBeenCalledTimes(2);
  expect(chat.snapshot()).toMatchObject({ busy: false, saving: false, working: false, dirty: false, phase: 'idle' });
  const final = await store.read(chat.snapshot().sessionId!, chat.snapshot().reference!);

  expect(final.messages.map(message => message.role)).toEqual(['user', 'assistant', 'user', 'assistant']);
  expect(frozen?.messages.map(message => message.role)).toEqual(['user']);
});

test('journal discovery stays off the model path and a failed read can be explicitly retried', async () => {
  const f = fixture(), store = new ChatStorage(f.bridge, f.storage), chat = new BrowserChat(store, f.inference, f.bridge);

  await chat.send('First turn'); await persisted(chat);
  const previous = chat.snapshot().reference;
  let reject!: (error: Error) => void;
  const gate = new Promise<never>((_resolve, fail) => { reject = fail; });
  const list = vi.spyOn(store, 'list').mockImplementation(() => gate);
  const save = vi.spyOn(store, 'save');

  await chat.send('Continue while journal discovery is stalled');
  await chat.send('Another turn while discovery is stalled');
  expect(f.requests).toHaveLength(3);
  expect(save).not.toHaveBeenCalled();
  expect(chat.snapshot()).toMatchObject({ busy: false, saving: true, reference: previous });
  reject(Error('Journal unavailable'));
  await vi.waitFor(() => expect(chat.snapshot()).toMatchObject({ saving: false, dirty: true, saveError: 'Journal unavailable' }));
  expect(chat.snapshot().error).toBeUndefined();
  list.mockRestore();
  await chat.retrySave(); await persisted(chat);
  expect(f.requests).toHaveLength(3);
  expect((await store.read(chat.snapshot().sessionId!, chat.snapshot().reference!)).messages).toHaveLength(6);
});

test('tools and model follow-up finish despite an in-flight failed save, and retry saves full history', async () => {
  const f = fixture(100, false, (_body, count) => ({ choices: [{ finish_reason: count === 1 ? 'tool_calls' : 'stop', message: count === 1 ? { content: null, tool_calls: [{ id: 'read-tool', type: 'function', function: { name: 'codemode', arguments: '{"code":"text(1)"}' } }] } : { content: 'Done' } }] }));
  const store = new ChatStorage(f.bridge, f.storage), chat = new BrowserChat(store, f.inference, f.bridge, undefined, { repository: 'owner/storage', workspace: 'workspace' });

  await chat.retrySave(); const savedReference = chat.snapshot().reference;
  let reject!: (error: Error) => void;

  vi.spyOn(store, 'save').mockImplementationOnce(() => new Promise((_resolve, fail) => { reject = fail; }));
  await chat.send('Keep this input if the upload fails');
  expect(f.requests).toHaveLength(2);
  // Unit hosts lack Worker; the browser regression exercises successful codemode.
  expect(chat.snapshot().messages.find(message => message.role === 'toolResult')).toMatchObject({ toolName: 'codemode' });
  reject(Error('Initial checkpoint failed'));
  await vi.waitFor(() => expect(chat.snapshot()).toMatchObject({ phase: 'idle', busy: false, dirty: true, saveError: 'Initial checkpoint failed', reference: savedReference }));
  expect(chat.snapshot().error).toBeUndefined();
  await chat.retrySave();
  expect(chat.snapshot().dirty).toBe(false);
  const saved = await store.read(chat.snapshot().sessionId!, chat.snapshot().reference!);

  expect(saved.messages.map(message => message.role)).toEqual(['user', 'assistant', 'toolResult', 'assistant']);
});

test('chat starts inference while source preload is stalled, refreshes later turns and excludes cache payloads from checkpoints', async () => {
  const f = fixture(), store = new ChatStorage(f.bridge, f.storage), workspace = { repository: 'owner/storage', workspace: 'workspace' };
  let finish!: (results: Record<string, unknown>[]) => void;
  const prepareSources = vi.fn((_workspace, _signal, progress) => { progress('github:app: sizing src · 12 directories, 200 files found');

    return new Promise<Record<string, unknown>[]>(resolve => { finish = resolve; }); });
  const chat = new BrowserChat(store, f.inference, f.bridge, undefined, workspace, f.bridge, { workspace: () => workspace, prepareSources });

  expect(prepareSources).toHaveBeenCalledTimes(1);
  expect(chat.snapshot().sources?.state).toBe('loading');
  const first = chat.send('Investigate source');

  await first;
  expect(f.requests).toHaveLength(1);
  expect(chat.snapshot().sources).toMatchObject({ state: 'loading', details: [expect.any(String), expect.stringContaining('200 files')] });
  finish([{ hydrated: true, sourcePayload: 'not-a-transcript-payload' }]);
  await vi.waitFor(() => expect(chat.snapshot().sources?.state).toBe('full'));
  expect(chat.snapshot().sources?.state).toBe('full');
  expect(f.requests).toHaveLength(1);
  await persisted(chat);
  expect(JSON.stringify(await store.read(chat.snapshot().sessionId!, chat.snapshot().reference!))).not.toMatch(/not-a-transcript-payload|200 files/);
  const second = chat.send('Investigate again');

  await vi.waitFor(() => expect(prepareSources).toHaveBeenCalledTimes(2));
  finish([{ hydrated: false, mode: 'directory' }]); await second;
  await vi.waitFor(() => expect(chat.snapshot().sources?.state).toBe('directory'));
});

test('stalled background preload times out while chat stays available', async () => {
  vi.useFakeTimers();

  try {
    const f = fixture(), store = new ChatStorage(f.bridge, f.storage), workspace = { repository: 'owner/storage', workspace: 'workspace' };
    let signal!: AbortSignal;
    const chat = new BrowserChat(store, f.inference, f.bridge, undefined, workspace, f.bridge, { prepareSources: async (_workspace, active) => { signal = active;

        return new Promise(() => {}); } });

    await vi.advanceTimersByTimeAsync(60001);
    expect(signal.aborted).toBe(true);
    expect(chat.snapshot()).toMatchObject({ busy: false, sources: { state: 'error', details: expect.arrayContaining([expect.stringContaining('60-second limit')]) } });
    await chat.send('Still available');
    expect(f.requests).toHaveLength(1);
    chat.stop();
  } finally { vi.useRealTimers(); }
});

test('Stop immediately aborts source warmup and prevents inference', async () => {
  const f = fixture(), store = new ChatStorage(f.bridge, f.storage), workspace = { repository: 'owner/storage', workspace: 'workspace' };
  let aborted = false;
  const chat = new BrowserChat(store, f.inference, f.bridge, undefined, workspace, f.bridge, { workspace: () => workspace,
    prepareSources: (_workspace, signal) => new Promise((_resolve, reject) => { signal.addEventListener('abort', () => { aborted = true; reject(Error('aborted')); }, { once: true }); }),
  });
  const pending = chat.send('Investigate source');

  chat.stop(); await pending;
  expect(aborted).toBe(true); expect(f.requests).toHaveLength(0);
  expect(chat.snapshot().phase).toBe('interrupted');
});

test('restored conversation polls only its retained workflow without inference or dispatch, recovers on another device and retains stale status after revocation', async () => {
  const f = fixture(), store = new ChatStorage(f.bridge, f.storage), original = new BrowserChat(store, f.inference, f.bridge);

  await original.retrySave();
  const saved = await store.read(original.snapshot().sessionId!, original.snapshot().reference!);
  const execution = { executionReference: crypto.randomUUID(), digest: 'd'.repeat(64), workspace: 'workspace', thread: 'thread', process: 'process', engineCommit: 'a'.repeat(40),
    userId: 7, installationId: 8, attemptedAt: '2026-11-25T00:00:00Z', state: 'dispatched' as const, runId: 123, connectionId: crypto.randomUUID(), storageRepository: 'owner/storage' };
  const checkpoint = { ...saved, workflow_executions: [execution] }, reference = await store.save(checkpoint);
  const connectionId = crypto.randomUUID(), operations: any[] = [];
  let revoked = false;

  const workflowBridge: PiBridge = async request => {
    operations.push(request);

    if (request.operation === 'connections') return (revoked ? [] : [{ id: connectionId, user: { id: 7 }, installation: { id: 8 } }]) as never;

    if (request.operation === 'workflowStatus') {
      expect(request.id).toBe(connectionId);

      if (!request.recoveryReceipt) throw Error('No device-local receipt');

      return { ...execution, executionState: 'in_progress', attempt: 1 } as never;
    }

    throw Error('Unexpected operation');
  };

  const chat = new BrowserChat(store, f.inference, f.bridge, { checkpoint, reference }, undefined, workflowBridge);

  await chat.refreshWorkflows();
  expect(chat.snapshot().workflows?.[0].observation?.executionState).toBe('in_progress');
  expect(f.requests).toHaveLength(0); expect(operations.some(op => op.operation === 'workflowStart')).toBe(false);
  const observedAt = chat.snapshot().workflows?.[0].observedAt;

  revoked = true; await expect(chat.refreshWorkflows()).rejects.toThrow('refresh incomplete');
  expect(chat.snapshot().workflows?.[0]).toMatchObject({ observedAt, error: expect.stringContaining('unavailable'), observation: { executionState: 'in_progress' } });
  expect(f.requests).toHaveLength(0);
  const other = new BrowserChat(store, f.inference, f.bridge, { checkpoint: saved, reference: original.snapshot().reference! }, undefined, workflowBridge);
  const count = operations.length;

  await other.refreshWorkflows(); expect(operations).toHaveLength(count);
});

test('post-turn S3 telemetry neither blocks chat completion nor fails saved history, and each invocation gets a trace', async () => {
  const f = fixture(), exports: any[] = [];
  let reject!: (reason: Error) => void;

  const bridge: PiBridge = async request => {
    if (request.operation !== 's3PiTelemetry') return f.bridge(request);

    exports.push(JSON.parse(Buffer.from(request.base64, 'base64').toString()));

    if (exports.length === 1) return new Promise((_resolve, fail) => { reject = fail; });

    return { key: `${f.storage.prefix}telemetry/pi-agent/trace.otel.json`, size: atob(request.base64).length } as never;
  };

  const store = new ChatStorage(bridge, f.storage), chat = new BrowserChat(store, f.inference, bridge);

  await chat.send('Private prompt that must not enter telemetry');
  await persisted(chat); await vi.waitFor(() => expect(exports).toHaveLength(1));
  expect(chat.snapshot()).toMatchObject({ busy: false, dirty: false, phase: 'idle', telemetry: { state: 'uploading' } });
  expect(exports).toHaveLength(1); expect(JSON.stringify(exports)).not.toContain('Private prompt');
  reject(Error('Private provider details')); await vi.waitFor(() => expect(chat.snapshot().telemetry?.state).toBe('failed'));
  expect(chat.snapshot().error).toBeUndefined(); expect((await store.list()).chats).toHaveLength(1);
  await chat.send('Next invocation'); await vi.waitFor(() => expect(chat.snapshot().telemetry?.state).toBe('saved'));
  const traces = exports.map(data => data.resourceSpans[0].scopeSpans[0].spans[0].traceId);

  expect(new Set(traces).size).toBe(2); expect(f.requests).toHaveLength(2);
});

test('completion and pinned review hints persist without inference, deduplicate on restore and reach only the next requested turn', async () => {
  const f = fixture(), store = new ChatStorage(f.bridge, f.storage), original = new BrowserChat(store, f.inference, f.bridge);

  await original.retrySave();
  const saved = await store.read(original.snapshot().sessionId!, original.snapshot().reference!);
  const execution = { executionReference: crypto.randomUUID(), digest: 'd'.repeat(64), workspace: 'workspace', thread: 'thread', process: 'native-config', engineCommit: 'a'.repeat(40), userId: 7, installationId: 8, attemptedAt: '2026-11-25T00:00:00Z', state: 'dispatched' as const, runId: 123, connectionId: crypto.randomUUID() };
  const checkpoint = { ...saved, workflow_executions: [execution] }, reference = await store.save(checkpoint);
  const review = { url: `https://example.test/app/#/reviews/exact?repository=owner%2Fstorage&workspace=workspace&version=${'b'.repeat(40)}&snapshot=${'c'.repeat(40)}`, version: 'b'.repeat(40), snapshot: 'c'.repeat(40) };
  let available = false;

  const workflowBridge: PiBridge = async request => {
    if (request.operation === 'connections') return [{ id: execution.connectionId, user: { id: 7 }, installation: { id: 8 } }] as never;

    if (request.operation === 'workflowStatus') return { ...execution, executionState: 'completed', conclusion: 'success', attempt: 1,
      progress: { schemaVersion: 1, workspace: execution.workspace, thread: execution.thread, process: execution.process, executionId: '123-1', updatedAt: new Date().toISOString(), currentStep: 'analysis', nextStep: 'human-review', cycle: 1, maxCycles: 4, roles: [], delivery: 'pending', analysis: available ? 'complete' : 'pending' },
      ...(available ? { review } : {}) } as never;

    throw Error(`Unexpected operation ${request.operation}`);
  };

  const chat = new BrowserChat(store, f.inference, f.bridge, { checkpoint, reference }, undefined, workflowBridge);

  f.setFailSave(true);
  await chat.refreshWorkflows();
  await vi.waitFor(() => expect(chat.snapshot().saveError).toBe('Storage offline'));
  expect(chat.snapshot().dirty).toBe(true);
  f.setFailSave(false);
  await chat.retrySave();
  await chat.refreshWorkflows();
  expect(chat.snapshot().workflowNotices).toHaveLength(1); expect(f.requests).toHaveLength(0);
  available = true; await chat.refreshWorkflows(); await chat.refreshWorkflows();
  await persisted(chat);
  expect(chat.snapshot().workflowNotices).toHaveLength(2); expect(f.requests).toHaveLength(0);
  const latest = await store.read(chat.snapshot().sessionId!, chat.snapshot().reference!);

  expect(latest.workflow_notices?.filter(n => !n.consumed)).toHaveLength(2);
  const restored = new BrowserChat(store, f.inference, f.bridge, { checkpoint: latest, reference: chat.snapshot().reference! }, undefined, workflowBridge);

  await restored.refreshWorkflows(); expect(restored.snapshot().workflowNotices).toHaveLength(2);
  await restored.send('What should I review?');
  await persisted(restored);
  expect(f.requests).toHaveLength(1);
  expect(f.requests[0].messages[0].content).toContain('Review request ready for workflow native-config');
  expect(f.requests[0].messages[0].content).toContain(review.url);
  expect((await store.read(restored.snapshot().sessionId!, restored.snapshot().reference!)).workflow_notices?.every(n => n.consumed)).toBe(true);
  await restored.send('Thanks');
  expect(f.requests[1].messages[0].content).not.toContain('Review request ready for workflow native-config');
  const unrelated = new BrowserChat(store, f.inference, f.bridge);

  await unrelated.send('Different conversation');
  expect(f.requests[2].messages[0].content).not.toContain('native-config');
});

function copiedStorageFixture(sameTimestamp = false) {
  const f = fixture(1, sameTimestamp);

  f.storage.endpoint = 'https://s3.us-west-004.backblazeb2.com/';
  const r2 = { ...f.storage, id: crypto.randomUUID(), revision: crypto.randomUUID(), endpoint: 'https://account.r2.cloudflarestorage.com/', region: 'auto' };
  const r2Ids = new Set<string>([r2.id]);

  const bridge: PiBridge = async request => {
    const r2Request = 'id' in request && r2Ids.has(request.id);

    if (r2Request && (request.operation === 's3Read' && request.versionId || request.operation === 's3List' && request.versions)) throw Error('R2 does not implement version operations');

    const result = await f.bridge(request);

    if (request.operation === 's3Checkpoint' || request.operation === 's3Read') return { ...(result as object), ...(!r2Request ? { versionId: 'b2-version' } : {}) } as never;

    if (request.operation === 's3List' && !r2Request) return { ...(result as object), objects: (result as { objects: object[] }).objects.map(value => ({ ...value, versionId: 'b2-version' })) } as never;

    return result as never;
  };

  return { ...f, bridge, r2, r2Ids };
}

test('copied B2 conversations require explicit durable import into R2; original objects and interrupted history survive', async () => {
  const f = copiedStorageFixture(), { r2, bridge } = f;
  const originalStore = new ChatStorage(bridge, f.storage), workspace = { repository: 'owner/storage', workspace: 'migrated-workspace' };
  const chat = new BrowserChat(originalStore, f.inference, bridge, undefined, workspace);

  await chat.send('Original B2 conversation'); await persisted(chat);
  const original = await originalStore.read(chat.snapshot().sessionId!, chat.snapshot().reference!);
  const pending = { ...original, phase: 'pending' as const, messages: [...original.messages, { role: 'user' as const, content: 'Interrupted request', timestamp: Date.now() }] };
  const pendingReference = await originalStore.save(pending);
  const copiedBytes = new Map(f.objects), target = new ChatStorage(bridge, r2);

  expect(await target.list()).toMatchObject({ chats: [], copied: [{ storage: chatStorageId(f.storage), conversations: 1 }] });
  await expect(target.read(original.session_id, pendingReference)).rejects.toThrow('Import copied conversations');
  // Foreign catalog entries must not poison fresh R2 conversations.
  const fresh = new BrowserChat(target, f.inference, bridge, undefined, workspace);

  await fresh.send('Fresh R2 conversation'); await persisted(fresh);
  expect((await target.list()).chats).toHaveLength(1);
  const calls = f.requests.length;

  await target.importCopied(); expect(f.requests).toHaveLength(calls);
  expect((await target.list()).copied).toEqual([]);
  expect((await target.list()).chats).toContainEqual(expect.objectContaining({ sessionId: original.session_id, workspace }));
  for (const [key, bytes] of copiedBytes) expect(f.objects.get(key)).toBe(bytes);
  const count = f.objects.size;

  await target.importCopied(); expect(f.objects.size).toBe(count);
  const otherConnection = { ...r2, id: crypto.randomUUID(), revision: crypto.randomUUID() };

  f.r2Ids.add(otherConnection.id);
  const otherDevice = new ChatStorage(bridge, otherConnection);
  const restored = await otherDevice.read(original.session_id, pendingReference);

  expect(restored).toEqual(pending);
  const continued = new BrowserChat(otherDevice, f.inference, bridge, { checkpoint: restored, reference: pendingReference });

  expect(continued.snapshot().phase).toBe('interrupted'); expect(f.requests).toHaveLength(calls);
  await continued.send(); await persisted(continued); expect(f.requests).toHaveLength(calls + 1);
  expect((await target.read(original.session_id, continued.snapshot().reference!)).storage).toBe(chatStorageId(r2));
  expect((await target.read(original.session_id, pendingReference)).storage).toBe(chatStorageId(f.storage));
  // Copying this import marker again cannot authorize a third destination.
  const third = new ChatStorage(bridge, { ...r2, bucket: 'another-r2-bucket' });

  await expect(third.read(original.session_id, pendingReference)).rejects.toThrow('Import copied conversations');
});

test('failed import is retryable and copied versioned catalog parent chains retain the final workspace', async () => {
  const f = copiedStorageFixture(true), source = new ChatStorage(f.bridge, f.storage), chat = new BrowserChat(source, f.inference, f.bridge);

  await chat.send('History'); await persisted(chat);
  const id = chat.snapshot().sessionId!;

  for (const workspace of ['first', 'second', 'third', 'fourth']) await source.assign(id, { repository: 'owner/storage', workspace });
  const target = new ChatStorage(f.bridge, f.r2);

  f.setFailSave(true); await expect(target.importCopied()).rejects.toThrow('Storage offline');
  expect((await target.list()).chats).toEqual([]);
  f.setFailSave(false); await target.importCopied();
  expect((await target.list()).chats).toMatchObject([{ sessionId: id, workspace: { workspace: 'fourth' } }]);
  const before = f.objects.size;

  await expect(new ChatStorage(f.bridge, { ...f.r2, allowUpload: false }).importCopied()).rejects.toThrow('immutable');
  expect(f.objects.size).toBe(before);
});

test('append-only destination import records retain multiple old storage fingerprints', async () => {
  const f = copiedStorageFixture(), workspace = { repository: 'owner/storage', workspace: 'workspace' };
  const first = new BrowserChat(new ChatStorage(f.bridge, f.storage), f.inference, f.bridge, undefined, workspace);

  await first.send('First source binding'); await persisted(first);
  f.storage.region = 'another-source-region';
  const second = new BrowserChat(new ChatStorage(f.bridge, f.storage), f.inference, f.bridge, undefined, workspace);

  await second.send('Second source binding'); await persisted(second);
  const target = new ChatStorage(f.bridge, f.r2);

  expect((await target.list()).copied).toHaveLength(2);
  await target.importCopied();
  expect((await target.list()).copied).toEqual([]);
  expect((await target.list()).chats.map(chat => chat.sessionId).sort()).toEqual([first.snapshot().sessionId, second.snapshot().sessionId].sort());
});

test('restored unresolved codemode calls become uncertainty observations without replay', async () => {
  const f = fixture(), store = new ChatStorage(f.bridge, f.storage), chat = new BrowserChat(store, f.inference, f.bridge);

  await chat.send('Start'); await persisted(chat);
  const checkpoint = await store.read(chat.snapshot().sessionId!, chat.snapshot().reference!);
  const assistant = checkpoint.messages.find(message => message.role === 'assistant')!;

  if (assistant.role !== 'assistant') throw Error('Assistant fixture missing');

  checkpoint.phase = 'pending'; checkpoint.messages.push({ ...assistant, stopReason: 'toolUse', content: [{ type: 'toolCall', id: 'lost-call', name: 'codemode', arguments: { code: 'await tools.workflow_start({})' } }] });
  const restored = new BrowserChat(store, f.inference, f.bridge, { checkpoint, reference: chat.snapshot().reference! });

  expect(restored.snapshot().phase).toBe('interrupted');
  expect(restored.snapshot().messages.at(-1)).toMatchObject({ role: 'toolResult', toolCallId: 'lost-call', isError: true });
  expect(JSON.stringify(restored.snapshot().messages.at(-1))).toContain('Do not replay');
  expect(f.requests).toHaveLength(1);
  await restored.retrySave();
  expect((await store.read(checkpoint.session_id, restored.snapshot().reference!)).messages.at(-1)?.role).toBe('toolResult');
});

test('Pi owns multi-round continuation and background snapshots retain full history and workspace context', async () => {
  const workspace = { repository: 'owner/storage', workspace: 'project-a' };
  const f = fixture(100, false, (body, count) => {
    expect(body.messages[0].content).toContain(JSON.stringify(workspace));
    expect(body.tools[0].function.description).toContain(JSON.stringify(workspace));

    return { choices: [{ finish_reason: count < 3 ? 'tool_calls' : 'stop', message: count < 3
      ? { content: null, tool_calls: [{ id: `read-${count}`, type: 'function', function: { name: 'unavailable_read', arguments: '{}' } }] }
      : { content: 'Final answer based on saved results' } }] };
  });
  const store = new ChatStorage(f.bridge, f.storage), chat = new BrowserChat(store, f.inference, f.bridge, undefined, workspace);

  await chat.send('Inspect this workspace'); await persisted(chat);
  expect(f.requests).toHaveLength(3); expect(chat.snapshot()).toMatchObject({ phase: 'idle', dirty: false });
  const saved = await store.read(chat.snapshot().sessionId!, chat.snapshot().reference!);

  expect(saved.messages.map(message => message.role)).toEqual(['user', 'assistant', 'toolResult', 'assistant', 'toolResult', 'assistant']);
  expect(saved.messages.filter(message => message.role === 'toolResult').map(message => message.toolCallId)).toEqual(['read-1', 'read-2']);
});

test('a message-save failure does not stop a tool or follow-up request', async () => {
  let f: ReturnType<typeof fixture>;

  f = fixture(100, false, (_body, count) => {
    f.setFailSave(true);

    return { choices: [{ finish_reason: count === 1 ? 'tool_calls' : 'stop', message: count === 1 ? { content: null, tool_calls: [{ id: 'read', type: 'function', function: { name: 'unavailable_read', arguments: '{}' } }] } : { content: 'Finished' } }] };
  });
  const chat = new BrowserChat(new ChatStorage(f.bridge, f.storage), f.inference, f.bridge);

  await chat.send('Do work'); expect(f.requests).toHaveLength(2);
  await vi.waitFor(() => expect(chat.snapshot()).toMatchObject({ phase: 'idle', dirty: true, saveError: 'Storage offline' }));
  expect(chat.snapshot().messages.some(message => message.role === 'toolResult')).toBe(true);
  f.setFailSave(false); await chat.retrySave(); expect(chat.snapshot().dirty).toBe(false); expect(f.requests).toHaveLength(2);
});

test('turn limits pause explicitly and a restored Continue uses saved results without replay', async () => {
  const f = fixture(100, false, (_body, count) => ({ choices: [{ finish_reason: count === 1 ? 'tool_calls' : 'stop', message: count === 1
    ? { content: null, tool_calls: [{ id: 'once', type: 'function', function: { name: 'unavailable_read', arguments: '{}' } }] }
    : { content: 'Continued from the saved result' } }] }));
  const store = new ChatStorage(f.bridge, f.storage), chat = new BrowserChat(store, f.inference, f.bridge, undefined, undefined, undefined, { limits: { modelTurns: 1 } });

  await chat.send('Work'); await persisted(chat); expect(f.requests).toHaveLength(1); expect(chat.snapshot()).toMatchObject({ phase: 'interrupted', dirty: false });
  expect(chat.snapshot().error).toContain('model turn budget');
  const saved = await store.read(chat.snapshot().sessionId!, chat.snapshot().reference!);
  const other = new BrowserChat(store, f.inference, f.bridge, { checkpoint: saved, reference: chat.snapshot().reference! });

  expect(f.requests).toHaveLength(1); await other.send(); await persisted(other); expect(f.requests).toHaveLength(2);
  expect(other.snapshot()).toMatchObject({ phase: 'idle', dirty: false });
  expect(other.snapshot().messages.filter(message => message.role === 'toolResult')).toHaveLength(1);
});

test('a failed result checkpoint does not block model follow-up or lose the in-memory result', async () => {
  const f = fixture(100, false, (_body, count) => ({ choices: [{ finish_reason: count === 1 ? 'tool_calls' : 'stop', message: count === 1 ? { content: null, tool_calls: [{ id: 'result-once', type: 'function', function: { name: 'unavailable_read', arguments: '{}' } }] } : { content: 'Used the result' } }] }));
  const store = new ChatStorage(f.bridge, f.storage), chat = new BrowserChat(store, f.inference, f.bridge);
  const originalSave = store.save.bind(store); let fail = true;

  vi.spyOn(store, 'save').mockImplementation(checkpoint => fail && checkpoint.messages.some(message => message.role === 'toolResult') ? Promise.reject(Error('Result checkpoint offline')) : originalSave(checkpoint));
  await chat.send('Read'); expect(f.requests).toHaveLength(2);
  await vi.waitFor(() => expect(chat.snapshot()).toMatchObject({ phase: 'idle', busy: false, dirty: true, saveError: 'Result checkpoint offline' }));
  expect(chat.snapshot().error).toBeUndefined();
  expect(chat.snapshot().messages.filter(message => message.role === 'toolResult')).toHaveLength(1);
  fail = false; await chat.retrySave(); expect(f.requests).toHaveLength(2);
  const saved = await store.read(chat.snapshot().sessionId!, chat.snapshot().reference!);

  expect(saved.messages.filter(message => message.role === 'toolResult')).toHaveLength(1);
});

test('URL scope is checked against durable membership before inference', async () => {
  const f = fixture(), store = new ChatStorage(f.bridge, f.storage), workspace = { repository: 'owner/storage', workspace: 'original' };
  const chat = new BrowserChat(store, f.inference, f.bridge, undefined, workspace, undefined, { workspace: () => ({ ...workspace, workspace: 'wrong' }) });

  await chat.send('Do not run in a different workspace'); expect(f.requests).toHaveLength(0);
  expect(chat.snapshot()).toMatchObject({ dirty: true, phase: 'interrupted' }); expect(chat.snapshot().error).toContain('workspace changed');
});

test('independent device continuations preserve separate branches and exact ancestry', async () => {
  const f = fixture(), store = new ChatStorage(f.bridge, f.storage), original = new BrowserChat(store, f.inference, f.bridge);

  await original.retrySave(); await original.send('Start'); await persisted(original);
  const reference = original.snapshot().reference!, checkpoint = await store.read(original.snapshot().sessionId!, reference);
  const left = new BrowserChat(store, f.inference, f.bridge, { checkpoint, reference }), right = new BrowserChat(store, f.inference, f.bridge, { checkpoint, reference });

  await left.send('Left'); await right.send('Right'); await persisted(left); await persisted(right);
  const records = [...f.objects.values()].map(base64 => JSON.parse(Buffer.from(base64, 'base64').toString()) as ChatCheckpoint);
  const children = records.filter(record => record.parent === reference);

  expect(children).toHaveLength(2); expect(new Set(children.map(record => record.branch_id)).size).toBe(2);
  expect(left.snapshot().reference).not.toBe(right.snapshot().reference);
});

test('failed user saves retain replies and allow new turns before explicit retry', async () => {
  const f = fixture(), store = new ChatStorage(f.bridge, f.storage), chat = new BrowserChat(store, f.inference, f.bridge);

  await chat.retrySave(); f.setFailSave(true); await chat.send('Keep this message');
  await vi.waitFor(() => expect(chat.snapshot()).toMatchObject({ dirty: true, phase: 'idle', saveError: 'Storage offline' }));
  expect(f.requests).toHaveLength(1);
  await chat.send('Continue while storage is offline'); expect(f.requests).toHaveLength(2);
  await vi.waitFor(() => expect(chat.snapshot().saving).toBe(false));
  f.setFailSave(false); await chat.retrySave();
  const checkpoint = await store.read(chat.snapshot().sessionId!, chat.snapshot().reference!);
  const restored = new BrowserChat(store, f.inference, f.bridge, { checkpoint, reference: chat.snapshot().reference! });

  expect(restored.snapshot().phase).toBe('idle'); expect(f.requests).toHaveLength(2);
  expect(restored.snapshot().messages).toHaveLength(4);
  expect(f.requests[0].messages.filter(message => message.role === 'user')).toEqual([{ role: 'user', content: 'Keep this message' }]);
});

test('checkpoint byte tampering and a mismatched model are rejected', async () => {
  const f = fixture(), store = new ChatStorage(f.bridge, f.storage), chat = new BrowserChat(store, f.inference, f.bridge);

  await chat.retrySave(); const reference = chat.snapshot().reference!, checkpoint = await store.read(chat.snapshot().sessionId!, reference);

  expect(() => new BrowserChat(store, { ...f.inference, model: 'different' }, f.bridge, { checkpoint, reference })).toThrow('saved conversation');
  f.objects.set(reference, btoa('{}'));
  await expect(store.read(checkpoint.session_id, reference)).rejects.toThrow('integrity');
});

test('catalog lists canonical conversations across pages, hides empty legacy drafts and opens the newest continuation', async () => {
  const f = fixture(1), store = new ChatStorage(f.bridge, f.storage);
  const empty = new BrowserChat(store, f.inference, f.bridge);

  await empty.retrySave();
  const first = new BrowserChat(store, f.inference, f.bridge);

  expect(f.objects.size).toBe(1); // Creating the handle alone writes nothing.
  await first.send('First conversation'); await first.send('Another turn'); await persisted(first);
  const reference = first.snapshot().reference!, checkpoint = await store.read(first.snapshot().sessionId!, reference);
  const fork = new BrowserChat(store, f.inference, f.bridge, { checkpoint, reference });

  await fork.send('Other device'); await persisted(fork);
  const second = new BrowserChat(store, f.inference, f.bridge);

  await second.send('Second conversation'); await persisted(second);
  f.listingRequests.length = 0;
  const { chats } = await store.list();

  expect(f.listingRequests.length).toBe(f.objects.size);
  expect(chats).toHaveLength(2);
  expect(chats.map(chat => chat.label)).toEqual(['Second conversation', 'First conversation']);
  expect(chats.find(chat => chat.sessionId === first.snapshot().sessionId)).toMatchObject({ reference: fork.snapshot().reference, messageCount: 6 });
  expect(chats.map(chat => chat.sessionId)).not.toContain(empty.snapshot().sessionId);
  expect((await store.read(first.snapshot().sessionId!, reference)).messages).toHaveLength(4);
});

test('same-millisecond checkpoint keys do not select a pending parent over its settled reply', async () => {
  const f = fixture(1, true), store = new ChatStorage(f.bridge, f.storage), chat = new BrowserChat(store, f.inference, f.bridge);

  await chat.send('Same timestamp'); await persisted(chat);
  expect((await store.list()).chats).toMatchObject([{ reference: chat.snapshot().reference, messageCount: 2 }]);
});

test('workspace association is durable across devices without rewriting transcripts or pinned branches', async () => {
  const f = fixture(1), store = new ChatStorage(f.bridge, f.storage), workspace = { repository: 'owner/storage', workspace: 'existing-nugs-workspace' };
  const chat = new BrowserChat(store, f.inference, f.bridge, undefined, workspace);

  expect(f.objects.size).toBe(0);
  await chat.send('Workspace conversation'); await persisted(chat);
  const reference = chat.snapshot().reference!, sessionId = chat.snapshot().sessionId!, checkpoint = await store.read(sessionId, reference);
  const otherStore = new ChatStorage(f.bridge, { ...f.storage, id: crypto.randomUUID(), revision: crypto.randomUUID() });

  expect((await otherStore.list()).chats).toMatchObject([{ sessionId, reference, workspace }]);
  const transcriptObjects = [...f.objects.entries()].filter(([, bytes]) => JSON.parse(atob(bytes)).profile === 'pi-web-chat-1');

  await otherStore.assign(sessionId, { ...workspace, workspace: 'another-workspace' });
  const stale = new BrowserChat(store, f.inference, f.bridge, { checkpoint, reference });

  await stale.send('Old device continues'); await persisted(stale);
  expect((await store.list()).chats).toMatchObject([{ sessionId, workspace: { ...workspace, workspace: 'another-workspace' }, messageCount: 4 }]);
  expect(await store.read(sessionId, reference)).toEqual(checkpoint);
  for (const [key, bytes] of transcriptObjects) expect(f.objects.get(key)).toBe(bytes);
  await store.assign(sessionId, null);
  const rows = (await otherStore.list()).chats;

  expect(rows).toHaveLength(1); expect(rows[0].workspace).toBeUndefined();
});

test('workspace moves sharing one broker timestamp consistently select the latest descendant across pages', async () => {
  const f = fixture(1, true), store = new ChatStorage(f.bridge, f.storage), chat = new BrowserChat(store, f.inference, f.bridge);

  await chat.send('Existing unassigned conversation');
  const id = chat.snapshot().sessionId!;

  expect((await store.list()).chats[0].workspace).toBeUndefined();
  for (const workspace of ['first', 'second', 'third', 'fourth']) await store.assign(id, { repository: 'owner/storage', workspace });
  expect((await store.list()).chats).toMatchObject([{ sessionId: id, workspace: { repository: 'owner/storage', workspace: 'fourth' } }]);
  await store.assign(id, null); expect((await store.list()).chats[0].workspace).toBeUndefined();
});

test('failed initial workspace persistence does not block inference and retry preserves full history and association', async () => {
  const f = fixture(), store = new ChatStorage(f.bridge, f.storage), workspace = { repository: 'owner/storage', workspace: 'workspace' };
  const chat = new BrowserChat(store, f.inference, f.bridge, undefined, workspace);

  f.setFailSave(true); await chat.send('Keep membership and message');
  expect(f.requests).toHaveLength(1); expect(chat.snapshot().dirty).toBe(true); expect(f.objects.size).toBe(0);
  await vi.waitFor(() => expect(chat.snapshot().saving).toBe(false));
  f.setFailSave(false); await chat.retrySave();
  expect((await store.list()).chats).toMatchObject([{ workspace, messageCount: 2 }]);
  expect(f.requests).toHaveLength(1);
});
