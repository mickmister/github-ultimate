import type { PiChatRuntime } from '../../../shared/pi-chat-contract';
let loading: Promise<PiChatRuntime> | undefined;
/** Load our built browser adapter, not a runtime supposedly injected by a relay.
 * The extension still authorizes every operation; this script grants nothing. */
export function runtime(): Promise<PiChatRuntime> {
  return loading ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.type = 'module';
    const base = process.env.EXPO_BASE_URL || '/';
    script.src = `${base.replace(/\/$/, '')}/pi-runtime/extension-runtime.js`;
    const failed = (message: string) => { loading = undefined; script.remove(); reject(Error(message)); };
    script.onload = () => {
      const host = (globalThis as typeof globalThis & { piWebExtension?: PiChatRuntime }).piWebExtension;
      if (host?.protocolVersion !== 2) { failed('Pi resources are incompatible. Reload and retry.'); return; }
      resolve(host);
    };
    script.onerror = () => failed('Could not load the Pi browser adapter. Build the web runtime, reload and retry.');
    document.head.append(script);
  });
}
