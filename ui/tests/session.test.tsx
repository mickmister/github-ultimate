import React from 'react';
import { create, act, type ReactTestRenderer } from 'react-test-renderer';
import { test, expect, vi } from 'vitest';
import { SessionProvider, useSession } from '../src/pi/context';
import { createNativeRuntime } from '../src/pi/native-runtime';
import { InferenceConnections, type InferenceRecord } from '../../src/inference-connections';
import type { PiBridge } from '../../hosted/pi-transport';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import type { PiChatRuntime, ChatHandle } from '../../shared/pi-chat-contract';
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
const record: InferenceRecord = { id: crypto.randomUUID(), revision: crypto.randomUUID(), name: 'Configured', model: 'not-opus', url: 'https://provider.example/v1/chat/completions', headers: [{ name: 'Authorization', value: 'private' }], hostedGrants: [{ origin: 'https://chat.example', subpath: '/' }] };
const storage = { id: crypto.randomUUID(), revision: crypto.randomUUID(), name: 'Existing bucket', endpoint: 'https://s3.example/', bucket: 'chats', prefix: 'existing/', region: 'us-east-1', addressing: 'path' as const, allowRead: true, allowUpload: true, allowOverwrite: false, hostedGrants: [] };
function fixture(mode: 'native' | 'browser' = 'native') {
  const objects = new Map<string, string>();
  let offline = false, status = 200, hold = false, cancelled = false, calls = 0, tool = false;
  const chunk = (delta: unknown, finish_reason: string | null = null) => `data: ${JSON.stringify({ id: 'controlled', choices: [{ index: 0, delta, finish_reason }] })}\n\n`;
  const inference = new InferenceConnections({ all: async () => [record], get: async () => record, put: async () => {}, remove: async () => {} }, async () => {
    calls++;
    if (status !== 200) return new Response('private error', { status });
    const parts = tool ? [chunk({ tool_calls: [{ index: 0, id: 'unsupported', type: 'function', function: { name: 'not_available_native', arguments: '{}' } }] }), chunk({}, 'tool_calls')] : [chunk({ content: 'Streamed ' }), chunk({ content: 'response 🌴' }), chunk({}, 'stop')];
    let index = 0;
    return new Response(new ReadableStream({ async pull(controller) {
      if (hold && index === 1) return;
      if (index < parts.length) controller.enqueue(new TextEncoder().encode(parts[index++]));
      else { controller.enqueue(new TextEncoder().encode('data: [DONE]\n\n')); controller.close(); }
    }, cancel() { cancelled = true; } }), { headers: { 'content-type': 'text/event-stream' } });
  });
  // Storage fixture speaks the production checkpoint protocol. It is not live S3.
  const bridge: PiBridge = async request => {
    if (request.operation.startsWith('inference')) return await (mode === 'native' ? inference.handleNative(request) : inference.handleHosted('https://chat.example/', request)) as never;
    if (request.operation === 's3Connections') return [storage] as never;
    if (request.operation === 's3Checkpoint') {
      if (offline) throw Error('Storage offline');
      const hash = bytesToHex(sha256(Uint8Array.from(atob(request.base64), c => c.charCodeAt(0))));
      const key = `${storage.prefix}pi-sessions/${request.sessionId}/${new Date().toISOString().replace(/[:.]/g, '-')}-${crypto.randomUUID()}-${hash}.json`;
      objects.set(key, request.base64); return { key, sha256: hash } as never;
    }
    if (request.operation === 's3List') return { objects: [...objects.keys()].map(key => ({ key, size: 1 })) } as never;
    if (request.operation === 's3Read') return { key: request.key, base64: objects.get(request.key), size: atob(objects.get(request.key)!).length } as never;
    if (request.operation === 's3PiTelemetry') throw Error('Fixture telemetry unavailable');
    throw Error(`Unsupported fixture capability: ${request.operation}`);
  };
  return { bridge, inference, objects, offline: (value: boolean) => { offline = value; }, status: (value: number) => { status = value; }, hold: () => { hold = true; }, tools: () => { tool = true; }, calls: () => calls, cancelled: () => cancelled };
}
async function saved(chat: ChatHandle) { await vi.waitFor(() => expect(chat.snapshot()).toMatchObject({ dirty: false, saving: false })); }
for (const platform of ['native', 'browser'] as const) {
  async function adapter(f: ReturnType<typeof fixture>): Promise<PiChatRuntime> {
    if (platform === 'native') return createNativeRuntime(f.bridge);
    vi.stubGlobal('window', {}); vi.stubGlobal('location', new URL('https://chat.example/'));
    const { createPiWebRuntime } = await import('../../hosted/pi-web-runtime');
    return createPiWebRuntime(undefined, f.bridge);
  }
  test(`${platform} adapter: streamed send, failed checkpoint, retry, restart and isolation`, async () => {
    const f = fixture(platform), api = await adapter(f);
    const connections = await api.connections();
    expect(connections.inference[0]).toMatchObject({ id: record.id, model: 'not-opus', transport: 'http-stream-v1' });
    expect(JSON.stringify(connections)).not.toContain('private');
    const chat = api.create(connections.inference[0], storage);
    const partials: string[] = [];
    chat.subscribe(() => partials.push(JSON.stringify(chat.snapshot().messages)));
    f.offline(true); await chat.send('One accepted turn');
    await vi.waitFor(() => expect(chat.snapshot().saveError).toBe('Storage offline'));
    expect(partials.some(value => value.includes('Streamed '))).toBe(true);
    expect(chat.snapshot().messages.at(-1)).toMatchObject({ role: 'assistant', content: [{ type: 'text', text: 'Streamed response 🌴' }] });
    f.offline(false); await chat.retrySave(); await saved(chat);
    const row = (await api.list(storage)).chats[0];
    const restarted = await adapter(f);
    const restored = await restarted.restore(connections.inference[0], storage, row.sessionId, row.reference);
    expect(f.calls()).toBe(1); expect(restored.snapshot().messages).toEqual(chat.snapshot().messages);
    await expect(restarted.restore({ ...connections.inference[0], model: 'other' }, storage, row.sessionId, row.reference)).rejects.toThrow('model');
    await expect(restarted.restore(connections.inference[0], { ...storage, bucket: 'other' }, row.sessionId, row.reference)).rejects.toThrow('original storage');
    await restored.send('Continue once'); await saved(restored); expect(f.calls()).toBe(2);
  });
  test(`${platform} adapter: provider auth rejection is visible and never automatically replayed`, async () => {
    const f = fixture(platform), api = await adapter(f), connection = (await api.connections()).inference[0];
    f.status(401); const chat = api.create(connection, storage); await chat.send('Retained');
    expect(JSON.stringify(chat.snapshot())).toContain('401');
    expect(chat.snapshot().messages.filter(m => m.role === 'user')).toHaveLength(1);
    await saved(chat); await chat.retrySave(); expect(f.calls()).toBe(1);
  });
  test(`${platform} adapter: stop cancels a real pending host stream`, async () => {
    const f = fixture(platform), api = await adapter(f), connection = (await api.connections()).inference[0]; f.hold();
    const chat = api.create(connection, storage), pending = chat.send('Stop this');
    await vi.waitFor(() => expect(JSON.stringify(chat.snapshot().messages)).toContain('Streamed '));
    chat.stop(); await pending; await vi.waitFor(() => expect(f.cancelled()).toBe(true));
    expect(chat.snapshot().busy).toBe(false); expect(f.calls()).toBe(1);
  });
}

test('native adapter under RN-style Response streams unsupported tool results durably, without executing side effects', async () => {
  const StandardResponse = globalThis.Response;
  class RNResponse extends StandardResponse {
    constructor(body?: BodyInit | null, init?: ResponseInit) {
      // Legacy RN Response stringifies ReadableStream; production shim must
      // supply its reader body.
      super(body instanceof ReadableStream ? String(body) : body, init);
      if (body instanceof ReadableStream) Object.defineProperty(this, 'body', { value: undefined, configurable: true });
    }
  }
  // Inject wire chunks while exposing RN Response to inferenceFetch.
  const f = fixture();
  let attempts = 0;
  const host: PiBridge = async request => {
    if (request.operation === 'inferenceOpen') {
      attempts++;
      return { status: 200, headers: { 'content-type': 'text/event-stream' } } as never;
    }
    if (request.operation === 'inferenceRead') {
      const delta = attempts === 1 ? { tool_calls: [{ index: 0, id: 'unsupported', type: 'function', function: { name: 'not_available_native', arguments: '{}' } }] } : { content: 'Tool unavailable; no effect executed.' };
      const chunk = (delta: unknown, finish_reason: string | null) => `data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason }] })}\n\n`;
      return { text: chunk(delta, null) + chunk({}, attempts === 1 ? 'tool_calls' : 'stop') + 'data: [DONE]\n\n', done: true } as never;
    }
    return f.bridge(request);
  };
  vi.stubGlobal('Response', RNResponse);
  try {
    const api = createNativeRuntime(host), connection = (await api.connections()).inference[0], chat = api.create(connection, storage);
    await chat.send('Request unsupported tool'); await saved(chat);
    expect(chat.snapshot().messages.map(m => m.role)).toEqual(['user', 'assistant', 'toolResult', 'assistant']);
    expect(chat.snapshot().messages[2]).toMatchObject({ role: 'toolResult', toolName: 'not_available_native', isError: true });
    const row = (await api.list(storage)).chats[0], restored = await api.restore(connection, storage, row.sessionId, row.reference);
    expect(restored.snapshot().messages).toEqual(JSON.parse(JSON.stringify(chat.snapshot().messages))); expect(attempts).toBe(2);
  } finally { vi.stubGlobal('Response', StandardResponse); }
});

test('mounted SessionProvider interaction: unused New is discardable offline, model change retains history, drafts/accepted turns are protected', async () => {
  const f = fixture(), api = createNativeRuntime(f.bridge), connection = (await api.connections()).inference[0];
  const seeded = api.create(connection, storage); await seeded.send('Saved history'); await saved(seeded);
  let session!: ReturnType<typeof useSession>;
  function Screen() { session = useSession(); return <>{session.snapshot.title}</>; }
  let tree!: ReactTestRenderer;
  await act(async () => { tree = create(<SessionProvider resolveRuntime={() => api}><Screen /></SessionProvider>); });
  await act(async () => session.select('storage', storage.id));
  await act(async () => { await session.history(); });
  expect(session.catalog).toHaveLength(1);
  await act(async () => session.select('model', connection.id)); expect(session.catalog).toHaveLength(1);
  await act(async () => session.fresh()); f.offline(true);
  await act(async () => session.select('model', connection.id)); expect(session.error).toBe('');
  await act(async () => session.fresh()); await act(async () => session.select('storage', storage.id)); expect(session.error).toBe('');
  await act(async () => session.fresh()); await act(async () => { await session.open(session.catalog[0]); }); expect(session.snapshot.messages).toHaveLength(2);
  await act(async () => session.setInput('Do not discard this draft'));
  await act(async () => session.fresh()); expect(session.input).toBe('Do not discard this draft'); expect(session.error).toContain('clear its draft');
  await act(async () => { expect(session.send()).toBe(true); });
  expect(session.input).toBe('');
  await act(async () => { await vi.waitFor(() => expect(session.snapshot.saveError).toBe('Storage offline')); });
  await act(async () => session.select('model', connection.id)); expect(session.snapshot.messages.filter(m => m.role === 'user')).toHaveLength(2);
  expect(session.error).toContain('Stop and save');
  await act(async () => tree.unmount());
});

test('mounted SessionProvider rejects disconnected send and retains draft', async () => {
  let session!: ReturnType<typeof useSession>;
  function Screen() { session = useSession(); return null; }
  let tree!: ReactTestRenderer;
  await act(async () => { tree = create(<SessionProvider resolveRuntime={() => createNativeRuntime(fixture().bridge)}><Screen /></SessionProvider>); });
  await act(async () => session.setInput('Keep draft'));
  await act(async () => { expect(session.send()).toBe(false); });
  expect(session.input).toBe('Keep draft');
  await act(async () => tree.unmount());
});

// These are actual native composer components with native presentation primitives
// replaced explicitly for a headless renderer. No OS keyboard/device claim.
vi.mock('react-native', () => ({ TextInput: 'TextInput', View: 'View', Text: 'Text', Pressable: 'Pressable', ActivityIndicator: 'ActivityIndicator', ScrollView: 'ScrollView', StyleSheet: { hairlineWidth: 1 } }));
vi.mock('react-native-reanimated', () => ({ default: { View: 'View', createAnimatedComponent: (component: unknown) => component }, FadeIn: { duration: () => ({}) }, FadeOut: {} }));
vi.mock('expo-glass-effect', () => ({ GlassContainer: 'GlassContainer', GlassView: 'GlassView', isLiquidGlassAvailable: () => false }));
vi.mock('expo-blur', () => ({ BlurView: 'BlurView' }));
vi.mock('../src/components/symbol-image', () => ({ SymbolImage: () => null }));
vi.mock('../src/components/touchable-glass', () => ({ TouchableGlass: 'TouchableGlass' }));
vi.mock('../src/components/chat/conversation', () => ({ useConversationContext: () => ({}) }));
test('native composer interaction uses mounted session admission: rejected draft retained, accepted send clears once and streams', async () => {
  const { PromptInputTextarea, PromptInputSubmit } = await import('../src/components/chat/prompt-input');
  const { ChatProvider } = await import('../src/components/chat/chat-context');
  const { createStreamingStore } = await import('../src/components/chat/streaming-store');
  const f = fixture(), api = createNativeRuntime(f.bridge), streamingStore = createStreamingStore();
  let session!: ReturnType<typeof useSession>, dismissals = 0;
  function Composer() {
    session = useSession();
    return <ChatProvider value={{ messages: [], input: session.input, setInput: session.setInput, isGenerating: session.snapshot.busy, streamingStore, onSend: () => { const accepted = session.send(); if (accepted) dismissals++; return accepted; } }}><PromptInputTextarea /><PromptInputSubmit /></ChatProvider>;
  }
  let tree!: ReactTestRenderer;
  await act(async () => { tree = create(<SessionProvider resolveRuntime={() => api}><Composer /></SessionProvider>); });
  const input = () => tree.root.findByType('TextInput' as any);
  const button = () => tree.root.findByType('Pressable' as any);
  await act(async () => input().props.onChangeText('Native draft'));
  await act(async () => button().props.onPress());
  expect(input().props.value).toBe('Native draft'); expect(dismissals).toBe(0); expect(f.calls()).toBe(0);
  await act(async () => input().props.onChangeText(''));
  await act(async () => { session.select('storage', storage.id); session.select('model', record.id); });
  await act(async () => input().props.onChangeText('Accepted native turn'));
  await act(async () => button().props.onPress());
  expect(input().props.value).toBe(''); expect(dismissals).toBe(1);
  await act(async () => { await vi.waitFor(() => expect(session.snapshot.busy).toBe(false)); });
  expect(f.calls()).toBe(1); expect(JSON.stringify(session.snapshot.messages)).toContain('Streamed response 🌴');
  await act(async () => tree.unmount());
});

vi.mock('../src/global.css', () => ({}));
vi.mock('../src/components/tw', () => ({ SafeAreaView: 'SafeAreaView' }));
vi.mock('../src/components/icon', () => ({ Icon: () => null }));
vi.mock('../src/components/mock-info', () => ({ MockInfo: () => null }));
vi.mock('lucide-react-native', () => ({ Plus: () => null }));
test('native drawer New chat creates a distinct session only after admission; draft, busy and unsaved work never navigate', async () => {
  const { DrawerContent } = await import('../src/components/drawer-content');
  const f = fixture(), api = createNativeRuntime(f.bridge);
  let session!: ReturnType<typeof useSession>;
  const navigate = vi.fn();
  function Screen() { session = useSession(); return <DrawerContent onNavigate={navigate} onOpenModal={() => {}} />; }
  let tree!: ReactTestRenderer;
  await act(async () => { tree = create(<SessionProvider resolveRuntime={() => api}><Screen /></SessionProvider>); });
  const pressNew = async () => { await act(async () => tree.root.findByProps({ accessibilityLabel: 'New chat' }).props.onPress()); };
  await pressNew(); expect(navigate).not.toHaveBeenCalled();
  await act(async () => { session.select('storage', storage.id); session.select('model', record.id); });
  await act(async () => session.setInput('First saved conversation'));
  await act(async () => { expect(session.send()).toBe(true); });
  await act(async () => { await saved(session.handle!); });
  const first = session.handle!;
  await act(async () => session.setInput('Protected draft'));
  await pressNew(); expect(navigate).not.toHaveBeenCalled(); expect(session.handle).toBe(first); expect(session.input).toBe('Protected draft');
  await act(async () => session.setInput(''));
  await pressNew(); expect(navigate).toHaveBeenCalledExactlyOnceWith('/'); expect(session.snapshot.messages).toHaveLength(0); expect(session.handle).not.toBe(first);
  navigate.mockClear();
  f.hold();
  await act(async () => session.setInput('Second session'));
  await act(async () => { expect(session.send()).toBe(true); });
  await act(async () => { await vi.waitFor(() => expect(JSON.stringify(session.snapshot.messages)).toContain('Streamed ')); });
  const second = session.handle!;
  await pressNew(); expect(navigate).not.toHaveBeenCalled(); expect(session.handle).toBe(second); expect(session.snapshot.busy).toBe(true);
  f.offline(true);
  await act(async () => second.stop());
  await act(async () => { await vi.waitFor(() => expect(session.snapshot.saveError).toBe('Storage offline')); });
  await pressNew(); expect(navigate).not.toHaveBeenCalled(); expect(session.handle).toBe(second);
  f.offline(false); await act(async () => { await second.retrySave(); await saved(second); await session.history(); });
  expect(new Set(session.catalog.map(row => row.sessionId)).size).toBe(2);
  await pressNew(); expect(navigate).toHaveBeenCalledExactlyOnceWith('/'); expect(session.snapshot.messages).toHaveLength(0);
  await act(async () => tree.unmount());
});
