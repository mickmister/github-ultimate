import React, { createContext, use, useEffect, useState, useSyncExternalStore, useRef } from 'react';
import type { ChatHandle, ChatSnapshot, PiChatRuntime, SavedChat } from '../../../shared/pi-chat-contract';
import type { PublicInferenceConnection } from '../../../src/inference-protocol';
import type { PublicS3Connection } from '../../../src/s3-protocol';
import { runtime } from './runtime';
const empty: ChatSnapshot = { title: 'New conversation', messages: [], busy: false, dirty: false, phase: 'idle' };
function useSessionModel(resolveRuntime: () => PiChatRuntime | Promise<PiChatRuntime>) {
  const [api, setApi] = useState<PiChatRuntime>();
  const [inference, setInference] = useState<PublicInferenceConnection[]>([]), [storage, setStorage] = useState<PublicS3Connection[]>([]);
  const [modelId, selectModel] = useState(''), [storageId, selectStorage] = useState('');
  const [handle, setHandle] = useState<ChatHandle>(), [catalog, setCatalog] = useState<SavedChat[]>([]), [error, setError] = useState('');
  const [input, setInput] = useState('');
  const opening = useRef(false), catalogRequest = useRef(0);
  const snapshot = useSyncExternalStore(handle?.subscribe ?? (() => () => {}), handle?.snapshot ?? (() => empty), () => empty);
  async function refresh() {
    try { const host = await resolveRuntime(); setApi(host); const connections = await host.connections(); setInference(connections.inference); setStorage(connections.storage); setError(''); }
    catch (cause) { setError(String(cause instanceof Error ? cause.message : cause)); }
  }
  useEffect(() => { void refresh(); }, []);
  async function history() {
    const request = ++catalogRequest.current;
    const selected = storage.find(item => item.id === storageId);
    if (!api || !selected) { setCatalog([]); return; }
    try { const result = await api.list(selected); if (request === catalogRequest.current) setCatalog(result.chats); } catch (cause) { if (request === catalogRequest.current) setError(String(cause)); }
  }
  useEffect(() => { void history(); }, [api, storageId]);
  function pair() {
    const i = inference.find(item => item.id === modelId), s = storage.find(item => item.id === storageId);
    if (!api || !i || !s) throw Error('Select an inference connection and S3 storage in Connections.');
    return { api, i, s };
  }
  function leave() {
    const current = handle?.snapshot();
    // An unused Pi handle starts dirty because its initial checkpoint is new.
    // It has no acknowledged turn/effect to protect and needs no storage write.
    const unsavedWork = current?.dirty && (current.messages.length > 0 || !!current.reference || current.phase !== 'idle');
    if (opening.current || current?.busy || unsavedWork || input) throw Error('Stop and save this conversation and clear its draft before switching. Retry save if needed.');
  }
  function select(kind: 'model' | 'storage', id: string) {
    try { leave(); if (kind === 'storage' && id !== storageId) { ++catalogRequest.current; setCatalog([]); } setHandle(undefined); (kind === 'model' ? selectModel : selectStorage)(id); setError(''); } catch (cause) { setError(String(cause)); }
  }
  function fresh(): boolean { try { leave(); const { api, i, s } = pair(); setHandle(api.create(i, s)); setError(''); return true; } catch (cause) { setError(String(cause)); return false; } }
  async function open(row: SavedChat) {
    if (opening.current) return false;
    try { leave(); const { api, i, s } = pair(); opening.current = true; setHandle(await api.restore(i, s, row.sessionId, row.reference)); setError(''); return true; } catch (cause) { setError(String(cause)); return false; } finally { opening.current = false; }
  }
  function send(): boolean {
    try {
      if (opening.current || !input.trim() || handle?.snapshot().busy || snapshot.busy || snapshot.phase !== 'idle') return false;
      let active = handle;
      if (!active) { const { api, i, s } = pair(); active = api.create(i, s); setHandle(active); }
      // Admission is synchronous. Once accepted, the host retains the user turn
      // even on provider/storage failure. Never automatically resubmit it.
      const before = active.snapshot();
      const pending = active.send(input);
      void pending.catch(cause => setError(String(cause)));
      // Async functions reject validation via their promise. Pi publishes busy
      // and the accepted user turn synchronously before its first await.
      if (active.snapshot() === before) return false;
      setInput(''); return true;
    } catch (cause) { setError(String(cause)); return false; }
  }
  return { inference, storage, modelId, storageId, select, refresh, history, catalog, open, fresh, snapshot, handle, error, input, setInput, send };
}
const Context = createContext<ReturnType<typeof useSessionModel> | null>(null);
/** Explicit injection is for controlled host tests, never a global fixture fallback. */
export function SessionProvider({ children, resolveRuntime = runtime }: { children: React.ReactNode; resolveRuntime?: () => PiChatRuntime | Promise<PiChatRuntime> }) { return <Context value={useSessionModel(resolveRuntime)}>{children}</Context>; }
export function useSession() { const value = use(Context); if (!value) throw Error('Missing SessionProvider'); return value; }
