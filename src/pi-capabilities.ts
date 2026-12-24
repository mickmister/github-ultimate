import { beadsCapability } from './beads-query';
import { workspaceContextCapabilities } from './workspace-source-tools';

// Workflow execution is registered directly from canonical devframe definitions.
// Legacy methodology execution tools are not a second model-visible backend.
export const piCapabilities = [beadsCapability, ...workspaceContextCapabilities];
