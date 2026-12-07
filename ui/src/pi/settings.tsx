import { PiConnections } from '../../../mobile/PiConnections';
import { ChatGPTConnections } from '../../../mobile/ChatGPTConnections';
import GitHubConnections from '../../../mobile/GitHubConnections';
export function ConnectionSettings() { return <><PiConnections /><ChatGPTConnections /><GitHubConnections /></>; }
