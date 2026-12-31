import { WorkerSourceCache, type SourceCacheRequest } from '../../hosted/source-search-client';
import { PiWorkspaceContext } from '../../hosted/pi-workspace-context';
import type { PiBridge } from '../../hosted/pi-transport';

declare global {
  interface Window {
    sourceHost(request: Parameters<PiBridge>[0]): Promise<unknown>;
    sourceExperiment: {
      request(request: SourceCacheRequest): Promise<any>;
      files(input: unknown): Promise<any>;
      preload(): Promise<any>;
      reopen(): void;
      cancel(): Promise<string>;
    };
  }
}
const cache = new WorkerSourceCache(), workspace = { repository: 'owner/storage', workspace: 'workspace' };
const send: PiBridge = async request => await window.sourceHost(request) as never;
let context = new PiWorkspaceContext(send, send, async () => workspace, cache);

window.sourceExperiment = {
  request: request => cache.request(request),
  files: input => context.files(input),
  preload: () => context.preload(),
  reopen: () => { context = new PiWorkspaceContext(send, send, async () => workspace, cache); },
  cancel: async () => {
    const controller = new AbortController();
    const task = cache.request({ operation: 'status' }, controller.signal);

    controller.abort();

    try { await task;

      return 'unexpected success'; } catch (error) { return String(error); }
  },
};
