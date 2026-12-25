import { BoardStore } from './board-store';
import { DiscussionBoards } from './discussion-board';
import { workflowActions } from './workflow-actions';
import { bridgeRequest as rawBridgeRequest } from './client';
import { instanceConfigurationGate } from './instance-configuration';
import { BrowserChat, ChatStorage, chatStorageId } from './pi-chat';
import type { PublicInferenceConnection } from '../src/inference-protocol';
import type { PublicS3Connection } from '../src/s3-protocol';
import type { PiWebRuntime } from './pi-chat-contract';
import { mobilePiRequest } from '../src/mobile-pi-client';
import type { PiBridge } from './pi-transport';
import { loadPreviewSlots } from './preview-slots';
import { loadChatWorkspaces } from './chat-workspaces';
import type { ChatWorkspace } from './pi-chat-contract';
import { PiBeads } from './pi-beads';
import { openPageStorage } from './page-storage';
import { loadWorkspaceCi } from './ci-status';
import { PiWorkspaceContext } from './pi-workspace-context';
import { clientTelemetry } from '../src/client-telemetry';
import { s3BucketURL } from '../src/s3-protocol';

declare const PI_WEB_INSTANCE_CONFIG: string | undefined;
const checkInstance = instanceConfigurationGate(typeof PI_WEB_INSTANCE_CONFIG === 'undefined' ? undefined : PI_WEB_INSTANCE_CONFIG, rawBridgeRequest);
let instanceReady: Promise<void> | undefined;
const readyInstance = () => instanceReady ??= checkInstance();

const bridgeRequest: typeof rawBridgeRequest = async (...args) => {
  await readyInstance();

  return rawBridgeRequest(...args);
};

// Keep native Pi transfer assembly out of the independently budgeted legacy pages.
let activePi = 0;
const waitingPi: (() => void)[] = [];
let activeStorage = false;
const waitingStorage: (() => void)[] = [];

const bridge: PiBridge = async (request, timeoutMs) => {
  const diagnostics = request.operation === 's3ClientTelemetry' || request.operation === 's3PiTelemetry' ? undefined : clientTelemetry();
  const operation = request.operation.startsWith('s3') ? 's3' : request.operation.startsWith('inference') ? 'inference' : 'github';
  const queued = diagnostics?.start('client.transport.queue', undefined, operation);

  // Share the two native transfer slots across chat, setup and lazy Runs reads.
  if (waitingPi.length + waitingStorage.length >= 64) { queued?.(true);

    throw Error('Pi transport queue is full. Retry after pending work finishes.'); }

  // S3 is serialized by its host anyway. Waiting writes must not occupy both
  // native transfer slots and strand inference behind a manual diagnostics PUT.
  const storage = request.operation.startsWith('s3');

  if (storage) {
    if (activeStorage) await new Promise<void>(resolve => waitingStorage.push(resolve));
    else activeStorage = true;
  }

  if (activePi >= 2) await new Promise<void>(resolve => waitingPi.push(resolve));
  else activePi++;

  queued?.();
  const finish = diagnostics?.start('client.transport.request', undefined, operation);

  try { return await bridgeRequest(request, timeoutMs, mobilePiRequest); }
  catch (error) { finish?.(true);

    throw error; }
  finally {
    finish?.(); const next = waitingPi.shift();

    if (next) next(); else activePi--;

    if (storage) { const nextStorage = waitingStorage.shift();

      if (nextStorage) nextStorage(); else activeStorage = false; }
  }
};

const runsBridge: PiBridge = (request, timeoutMs) => request.operation.startsWith('s3') ? bridge(request, timeoutMs) : bridgeRequest(request, timeoutMs);

const workspace = () => {
  const params = new URLSearchParams(location.search), repository = params.get('repository'), workspace = params.get('workspace');

  return repository && workspace ? { repository, workspace } : undefined;
};

export function createPiWebRuntime(beads = new PiBeads(bridgeRequest)): PiWebRuntime {
  const boards = new DiscussionBoards(async (request, signal) => { signal?.throwIfAborted(); const result = await bridge(request);

    signal?.throwIfAborted();

    return result; });
  let sourceController: AbortController | undefined;
  const options = { workspace, beadsQuery: beads.query.bind(beads), prepareSources: async (selected: ChatWorkspace, signal: AbortSignal, progress: (message: string) => void) => {
    sourceController?.abort();
    const controller = sourceController = new AbortController();
    const context = new PiWorkspaceContext(bridgeRequest, bridge, async () => {
      const current = workspace();

      return current?.repository.toLowerCase() === selected.repository.toLowerCase() && current.workspace === selected.workspace ? selected : undefined;
    });
    const abort = () => controller.abort();

      signal.addEventListener('abort', abort, { once: true });

    try { signal.throwIfAborted();

        return await context.preload(controller.signal, progress); }
    finally { signal.removeEventListener('abort', abort); }
  } };
  let settings: ReturnType<typeof openPageStorage> | undefined;

  const preferences = async () => {
    await readyInstance();

    return clientTelemetry().measure('client.preferences.restore', async () => (await (settings ??= openPageStorage())).storage);
  };

  let runs: Promise<import('./pi-runs-contract').PiRuns> | undefined;

  return {
    workflowAction: workflowActions(bridge),
  protocolVersion: 2,
  boardStore: (storage, boardId) => {
    if (!storage.allowRead || !storage.allowUpload || !storage.allowOverwrite) throw Error('Select a board profile with read/upload/overwrite authority');

    return new BoardStore(async (request, signal) => { signal?.throwIfAborted(); const result = await bridge(request);

        signal?.throwIfAborted();

        return result; }, storage, boardId);
  },
  discussionBoard: (storage, scope, boardId, crop, chatStorage) => boards.open(storage, scope, boardId, crop, chatStorage),
  beads: (selected, connectionId) => beads.select(selected, connectionId),
  preferences,
   runs: () => runs ??= import('./pi-runs').then(({ BrowserRuns }) => new BrowserRuns(runsBridge, preferences)),
   uploadClientDiagnostics: async (storage, pageId, data) => {
     const bytes = new TextEncoder().encode(JSON.stringify(data));

     if (bytes.length > 128 * 1024) throw Error('Diagnostics snapshot exceeds its upload limit.');

     let binary = '';

      for (let offset = 0; offset < bytes.length; offset += 16384) binary += String.fromCharCode(...bytes.subarray(offset, offset + 16384));
     const receipt = await bridge<{ url: string; key: string; size: number; inputSize: number; format: string; versionId?: string }>({ operation: 's3ClientTelemetry', id: storage.id, revision: storage.revision, pageId, base64: btoa(binary) }, 35000);
     const expected = s3BucketURL(storage);

     if (!receipt.key.startsWith(`${storage.prefix}telemetry/pi-client/`) || !receipt.key.endsWith('.parquet') || receipt.format !== 'parquet' || receipt.inputSize !== bytes.length || receipt.size <= 0 || receipt.size > 512 * 1024) throw Error('Invalid diagnostics receipt.');

     const parts = receipt.key.slice(`${storage.prefix}telemetry/pi-client/`.length).split('/');

     if (parts.length !== 3 || !/^\d{4}-\d{2}-\d{2}$/.test(parts[0]) || parts[1] !== pageId || !parts[2].startsWith(data.resourceSpans[0].scopeSpans[0].spans[0].traceId + '-') || !/^[a-f0-9-]+\.parquet$/.test(parts[2])) throw Error('Diagnostics receipt belongs to another snapshot.');

     expected.pathname += receipt.key.split('/').map(encodeURIComponent).join('/');

     if (receipt.versionId) expected.searchParams.set('versionId', receipt.versionId);

     if (receipt.url !== expected.href) throw Error('Invalid diagnostics object URL.');

     return receipt;
   },
   connections: async () => ({ inference: await clientTelemetry().measure('client.connections.inference', () => bridge<PublicInferenceConnection[]>({ operation: 'inferenceConnections' })), storage: await clientTelemetry().measure('client.connections.s3', () => bridge<PublicS3Connection[]>({ operation: 's3Connections' })) }),
  storageId: chatStorageId,
   list: (storage: PublicS3Connection) => clientTelemetry().measure('client.conversations.list', () => new ChatStorage(bridge, storage).list()),
  importCopied: (storage: PublicS3Connection) => new ChatStorage(bridge, storage).importCopied(),
  // Git/nugs reads use the existing GitHub bridge, not the Pi-only native
  // transfer protocol. Credentials remain in the approved host connection.
   previews: async (search: string) => {
     const raw = (await preferences()).getItem('pi-web:default-workspace-store:v1');

     return clientTelemetry().measure('client.previews.load', () => loadPreviewSlots(bridgeRequest, search, raw ? JSON.parse(raw) : undefined));
   },
   workspaces: () => loadChatWorkspaces(bridgeRequest),
   workspaceCi: selected => clientTelemetry().measure('client.workspace_ci.load', () => loadWorkspaceCi(bridgeRequest, selected)),
  create: (inference: PublicInferenceConnection, storage: PublicS3Connection, selected?: ChatWorkspace) => new BrowserChat(new ChatStorage(bridge, storage), inference, bridge, undefined, selected, bridgeRequest, { ...options, discussionAccess: () => boards.access(storage.id + ':' + storage.revision) }),
  move: async (storage: PublicS3Connection, sessionId: string, workspace: ChatWorkspace | null) => {
    const objects = new ChatStorage(bridge, storage);

    if (!(await objects.list()).chats.some(chat => chat.sessionId === sessionId)) throw Error('Conversation no longer exists in this storage.');

    await objects.assign(sessionId, workspace);
  },
  restore: async (inference: PublicInferenceConnection, storage: PublicS3Connection, sessionId: string, reference: string) => {
    const objects = new ChatStorage(bridge, storage);

    return clientTelemetry().measure('client.conversation.restore', async () => new BrowserChat(objects, inference, bridge, { checkpoint: await objects.read(sessionId, reference), reference }, undefined, bridgeRequest, { ...options, discussionAccess: () => boards.access(storage.id + ':' + storage.revision) }));
  },
  };
}

window.piWebExtension = createPiWebRuntime();
