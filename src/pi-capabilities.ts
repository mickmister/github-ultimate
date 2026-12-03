import { workflowTools } from './workflow-interface';
import { beadsCapability } from './beads-query';
import { workspaceContextCapabilities } from './workspace-source-tools';
export const piCapabilities = [...workflowTools, beadsCapability, ...workspaceContextCapabilities];
