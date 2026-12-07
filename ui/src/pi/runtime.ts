import "./polyfills";
import { pi } from '../../../mobile/pi';
import { PiChat, ChatStorage, chatStorageId } from '../../../shared/pi-chat';
import type { PiChatRuntime } from '../../../shared/pi-chat-contract';
import type { PiBridge } from '../../../hosted/pi-transport';
// Direct trusted host calls, not a fabricated hosted deployment or WebView grant.
const bridge: PiBridge = async request => {
  if (request.operation.startsWith('inference')) return await pi.inference.handleNative(request) as never;
  if (request.operation.startsWith('s3')) return await pi.s3.handleNative(request) as never;
  throw Error(`Native capability unavailable: ${request.operation}`);
};
export function runtime(): PiChatRuntime {
  return {
    protocolVersion: 2, storageId: chatStorageId,
    connections: async () => ({ inference: await bridge({ operation: 'inferenceConnections' }), storage: await bridge({ operation: 's3Connections' }) }),
    list: storage => new ChatStorage(bridge, storage).list(),
    create: (inference, storage, workspace) => new PiChat(new ChatStorage(bridge, storage), inference, bridge, undefined, workspace),
    restore: async (inference, storage, sessionId, reference) => {
      const objects = new ChatStorage(bridge, storage);
      const workspace = (await objects.list()).chats.find(row => row.sessionId === sessionId)?.workspace;
      return new PiChat(objects, inference, bridge, { checkpoint: await objects.read(sessionId, reference), reference }, undefined, bridge, { workspace: workspace ? () => workspace : undefined });
    },
  };
}
