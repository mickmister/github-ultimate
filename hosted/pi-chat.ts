// Browser adapter: worker/codemode tooling stays out of the native session core.
import { PiChat } from '../shared/pi-chat';
import { piWorkflowTools } from './pi-workflow-tools';
export { ChatStorage, chatStorageId, type ChatCheckpoint } from '../shared/pi-chat';
export class BrowserChat extends PiChat {
  constructor(...args: ConstructorParameters<typeof PiChat>) {
    args[6] = { ...args[6], tools: piWorkflowTools };
    super(...args);
  }
}
