import type { PiChatRuntime } from '../../../shared/pi-chat-contract';
export function runtime(): PiChatRuntime {
  const host = (globalThis as typeof globalThis & { piWebExtension?: PiChatRuntime }).piWebExtension;
  if (!host || host.protocolVersion !== 2) throw Error('Open this page through an approved Pi Web/extension host to connect. No browser host is available.');
  return host;
}
