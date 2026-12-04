import { bridgeRequest } from './client';
import { BrowserChat, ChatStorage, chatStorageId } from './pi-chat';
import type { PublicInferenceConnection } from '../src/inference-protocol';
import type { PublicS3Connection } from '../src/s3-protocol';
import type { PiWebRuntime } from './pi-chat-contract';
import { mobilePiRequest } from '../src/mobile-pi-client';
import type { PiBridge } from './pi-transport';
import { loadPreviewSlots } from './preview-slots';
import type { ChatWorkspace } from './pi-chat-contract';
import { PiBeads } from './pi-beads';
import { openPageStorage } from './page-storage';
import { loadWorkspaceCi } from './ci-status';
import { PiWorkspaceContext } from './pi-workspace-context';

// Keep native Pi transfer assembly out of the independently budgeted legacy pages.
let activePi = 0;
const waitingPi: (() => void)[] = [];
const bridge: PiBridge = async (request, timeoutMs) => {
  // Share the two native transfer slots across chat, setup and lazy Runs reads.
  if (waitingPi.length >= 64) throw Error('Pi transport queue is full. Retry after pending work finishes.');
  if (activePi >= 2) await new Promise<void>(resolve => waitingPi.push(resolve));
  else activePi++;
  try { return await bridgeRequest(request, timeoutMs, mobilePiRequest); }
  finally { const next = waitingPi.shift(); if (next) next(); else activePi--; }
};
const runsBridge: PiBridge = (request, timeoutMs) => request.operation.startsWith('s3') ? bridge(request, timeoutMs) : bridgeRequest(request, timeoutMs);
const workspace = () => {
  const params = new URLSearchParams(location.search), repository = params.get('repository'), workspace = params.get('workspace');
  return repository && workspace ? { repository, workspace } : undefined;
};
export function createPiWebRuntime(beads = new PiBeads(bridgeRequest)): PiWebRuntime {
  let sourceController: AbortController | undefined;
  const options = { workspace, beadsQuery: beads.query.bind(beads), prepareSources: async (selected: ChatWorkspace, signal: AbortSignal) => {
    sourceController?.abort();
    const controller = sourceController = new AbortController();
    const context = new PiWorkspaceContext(bridgeRequest, bridge, async () => {
      const current = workspace();
      return current?.repository.toLowerCase() === selected.repository.toLowerCase() && current.workspace === selected.workspace ? selected : undefined;
    });
    const abort = () => controller.abort(); signal.addEventListener('abort', abort, { once: true });
    try { signal.throwIfAborted(); return await context.preload(controller.signal); }
    finally { signal.removeEventListener('abort', abort); }
  } };
  let settings: ReturnType<typeof openPageStorage> | undefined;
  const preferences = async () => (await (settings ??= openPageStorage())).storage;
  let runs: Promise<import('./pi-runs-contract').PiRuns> | undefined;
  return {
  protocolVersion: 2,
  beads: (selected, connectionId) => beads.select(selected, connectionId),
  preferences,
   runs: () => runs ??= import('./pi-runs').then(({ BrowserRuns }) => new BrowserRuns(runsBridge, preferences)),
  connections: async () => ({ inference: await bridge<PublicInferenceConnection[]>({ operation: 'inferenceConnections' }), storage: await bridge<PublicS3Connection[]>({ operation: 's3Connections' }) }),
  storageId: chatStorageId,
  list: (storage: PublicS3Connection) => new ChatStorage(bridge, storage).list(),
  importCopied: (storage: PublicS3Connection) => new ChatStorage(bridge, storage).importCopied(),
  // Git/nugs reads use the existing GitHub bridge, not the Pi-only native
  // transfer protocol. Credentials remain in the approved host connection.
   previews: async (search: string) => {
     const raw = (await preferences()).getItem('pi-web:default-workspace-store:v1');
     return loadPreviewSlots(bridgeRequest, search, raw ? JSON.parse(raw) : undefined);
   },
   workspaceCi: selected => loadWorkspaceCi(bridgeRequest, selected),
  create: (inference: PublicInferenceConnection, storage: PublicS3Connection, selected?: ChatWorkspace) => new BrowserChat(new ChatStorage(bridge, storage), inference, bridge, undefined, selected, bridgeRequest, options),
  move: async (storage: PublicS3Connection, sessionId: string, workspace: ChatWorkspace | null) => {
    const objects = new ChatStorage(bridge, storage);
    if (!(await objects.list()).chats.some(chat => chat.sessionId === sessionId)) throw Error('Conversation no longer exists in this storage.');
    await objects.assign(sessionId, workspace);
  },
  restore: async (inference: PublicInferenceConnection, storage: PublicS3Connection, sessionId: string, reference: string) => {
    const objects = new ChatStorage(bridge, storage);
    return new BrowserChat(objects, inference, bridge, { checkpoint: await objects.read(sessionId, reference), reference }, undefined, bridgeRequest, options);
  },
  };
}
window.piWebExtension = createPiWebRuntime();
