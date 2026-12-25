import { BoardStore } from '../../../hosted/board-store';
import { DiscussionBoards } from '../../../hosted/discussion-board';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppState } from 'react-native';
import { BrowserChat, ChatStorage, chatStorageId } from '../../../hosted/pi-chat-core';
import type { PiBridge } from '../../../hosted/pi-transport';
import type { PublicInferenceConnection } from '../../../src/inference-protocol';
import type { PublicS3Connection } from '../../../src/s3-protocol';
import { nativeServices } from './native-services';
import { AsyncCache } from './async-cache';
import { ForegroundAccess, lifecycleUnavailable } from './app-state';
import { CACHE_KEY, SELECTION_KEY } from './controller';
import type { Runtime, Workspace } from './contracts';

export const persistence = new AsyncCache(AsyncStorage, [CACHE_KEY, SELECTION_KEY]);

export function initialWorkspace(): Workspace | undefined { return undefined; }

export function selectWorkspace(_workspace: Workspace) {}

const access = new ForegroundAccess(AppState.currentState);

export function onBackground(flush: () => void, resume?: () => void) {
  return access.observe(AppState, () => { flush(); void persistence.drain().catch(() => { /* subsequent cache access reports the durable failure */ }); nativeServices.inference.cancelActive(); }, resume);
}

const bridge: PiBridge = async <T,>(request: Parameters<PiBridge>[0]): Promise<T> => {
  const current = access.fence();

  if (!current()) throw lifecycleUnavailable();

  if (request.operation.startsWith('inference')) return await nativeServices.inference.handleNative(request, current) as T;

  if (request.operation.startsWith('s3')) return await nativeServices.s3.handleNative(request, current) as T;

  throw Error('Workflow and GitHub tools are not connected in native foreground chat');
};

export async function loadRuntime(): Promise<Runtime> {
  // Export is not execution: fail explicitly if the installed Hermes/Expo
  // environment lacks a required portable primitive rather than corrupt data.
  for (const name of ['TextEncoder', 'TextDecoder', 'structuredClone', 'atob', 'btoa', 'AbortController'] as const) {
    if (typeof globalThis[name] !== 'function') throw Error(`Native runtime missing ${name}; rebuild with the supported Expo runtime`);
  }

  await persistence.hydrate();
  const storage = (value: { id: string }) => value as PublicS3Connection;
  const boards = new DiscussionBoards(async (request, signal) => { signal?.throwIfAborted(); const result = await bridge(request);

    signal?.throwIfAborted();

    return result; });
  const options = (value: { id: string; revision: string }) => ({ foregroundOnly: true, discussionAccess: () => boards.access(value.id + ':' + value.revision) });

  return {
    protocolVersion: 2,
    boardStore: (value, boardId) => {
      if (!value.allowRead || !value.allowUpload || !value.allowOverwrite) throw Error('Select a board profile with read/upload/overwrite authority');

      return new BoardStore(async (request, signal) => { signal?.throwIfAborted(); const result = await bridge(request);

        signal?.throwIfAborted();

        return result; }, storage(value), boardId);
    },
    discussionBoard: (value, scope, boardId, crop, chatValue) => boards.open(storage(value), scope, boardId, crop, storage(chatValue || value)),
    workspaceFreeChat: true,
    connections: async () => {
      const current = access.fence();
      const inference = await bridge<PublicInferenceConnection[]>({ operation: 'inferenceConnections' });
      const storage = await bridge<PublicS3Connection[]>({ operation: 's3Connections' });

      if (!current()) throw lifecycleUnavailable();

      return { inference, storage };
    },
    storageId: value => chatStorageId(storage(value)),
    list: value => new ChatStorage(bridge, storage(value)).list(),
    create: (inference, value, workspace) => new BrowserChat(new ChatStorage(bridge, storage(value)), inference as PublicInferenceConnection, bridge, undefined, workspace, bridge, options(value)),
    restore: async (inference, value, id, reference) => {
      const objects = new ChatStorage(bridge, storage(value));

      return new BrowserChat(objects, inference as PublicInferenceConnection, bridge, { checkpoint: await objects.read(id, reference), reference }, undefined, bridge, options(value));
    },
  };
}
