import { BrowserChat as CoreChat } from './pi-chat-core';
import { piWorkflowTools } from './pi-workflow-tools';

export { ChatStorage, chatStorageId } from './pi-chat-core';
export type { ChatCheckpoint } from './pi-chat-core';
/** Browser composition retains the hosted workflow tool surface. */
export class BrowserChat extends CoreChat {
  constructor(...args: ConstructorParameters<typeof CoreChat>) {
    args[6] = { ...args[6], workflowTools: piWorkflowTools };
    super(...args);
  }
}
