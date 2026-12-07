import "./polyfills";
import { pi } from '../../../mobile/pi';
import { createNativeRuntime } from './native-runtime';
import type { PiBridge } from '../../../hosted/pi-transport';
// Direct trusted host calls, not a fabricated hosted deployment or WebView grant.
const bridge: PiBridge = async request => {
  if (request.operation.startsWith('inference')) return await pi.inference.handleNative(request) as never;
  if (request.operation.startsWith('s3')) return await pi.s3.handleNative(request) as never;
  throw Error(`Native capability unavailable: ${request.operation}`);
};
export function runtime() { return createNativeRuntime(bridge); }
