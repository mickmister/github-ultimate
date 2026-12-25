import type { PublicInferenceConnection } from '../src/inference-protocol';
import type { PublicS3Connection } from '../src/s3-protocol';
import type { PreviewCatalog } from './preview-slots';
import type { AgentMessage } from '@earendil-works/pi-agent-core';
import type { WorkflowDelivery, WorkflowObservation } from '../src/workflow-interface';

/** Canonical runtime messages come from the pinned published Pi SDK. */
export type ChatMessage = Extract<AgentMessage, { role: 'user' | 'assistant' | 'toolResult' }>;
export type ChatWorkspace = { repository: string; workspace: string };
export type SavedChat = { sessionId: string; reference: string; label: string; updatedAt: string; messageCount: number; workspace?: ChatWorkspace };
export type ChatCatalog = { chats: SavedChat[]; copied?: { storage: string; conversations: number }[] };
export type ChatWorkflow = { execution: WorkflowDelivery & { storageRepository?: string }; observation?: WorkflowObservation; observedAt?: string; error?: string };

export function workflowNeedsRefresh(workflow: ChatWorkflow) {
  const observed = workflow.observation;

  if (observed?.executionState !== 'completed') return true;

  // Completion and review publication are separate. Do not stop observing a
  // delivered run while its review/analysis projection is still arriving.
  const analysis = observed.progress?.analysis ?? observed.result?.analysis;

  if (analysis === 'pending' || analysis === 'running') return true;

  if (observed.result?.delivery?.status !== 'delivered') return false;

  // Failed CI can be rerun independently of the completed development execution.
  return !observed.sourceCi || observed.sourceCi.partial || observed.sourceCi.state !== 'success';
}

export type ChatSnapshot = { sessionId?: string; reference?: string; title: string; messages: ChatMessage[]; busy: boolean; dirty: boolean; saving?: boolean; saveError?: string; working?: boolean; phase: 'idle' | 'pending' | 'interrupted'; error?: string; streaming?: boolean; telemetry?: import('./pi-telemetry').PiTelemetryStatus; workflows?: ChatWorkflow[]; workflowNotices?: import('../src/workflow-notifications').WorkflowNotice[]; sources?: { state: 'loading' | 'full' | 'directory' | 'error'; message: string; details?: string[] } };
export interface ChatHandle {
  snapshot(): ChatSnapshot;
  subscribe(listener: () => void): () => void;
  retrySave(): Promise<void>;
  send(text?: string, discussion?: import('../src/discussion-protocol').DiscussionAdmission): Promise<void>;
  stop(): void;
  refreshWorkflows?(signal?: AbortSignal): Promise<void>;
}
export interface PiWebRuntime {
  protocolVersion: 2;
  boardStore?: (storage: PublicS3Connection, boardId: string) => import('./board-store').BoardStore;
  discussionBoard?: (storage: PublicS3Connection, scope: string, boardId: string, crop: (image: import('./discussion-images').ImageBytes, region: NonNullable<import('../src/discussion-protocol').DiscussionContext['region']>) => Promise<import('./discussion-images').ImageBytes>, chatStorage?: PublicS3Connection) => ReturnType<import('./discussion-board').DiscussionBoards['open']>;
  workflowAction?: (tool: import('../src/workflow-canonical').CanonicalWorkflowTool, input: Record<string, unknown>) => Promise<unknown>;
  beads(workspace?: ChatWorkspace, connectionId?: string): import('./pi-beads').PiBeadsHandle | undefined;
  preferences(): Promise<import('../src/page-storage').HydratedPageStorage>;
  runs?(): Promise<import('./pi-runs-contract').PiRuns>;
  uploadClientDiagnostics?(storage: PublicS3Connection, pageId: string, data: import('../src/pi-telemetry-protocol').PiTelemetryData): Promise<{ url: string; key: string; size: number; versionId?: string }>;
  connections(): Promise<{ inference: PublicInferenceConnection[]; storage: PublicS3Connection[] }>;
  storageId(storage: PublicS3Connection): string;
  list(storage: PublicS3Connection): Promise<ChatCatalog>;
  importCopied(storage: PublicS3Connection): Promise<void>;
  previews(search: string): Promise<PreviewCatalog>;
  workspaces?(): Promise<{ workspaces: ChatWorkspace[]; notices?: string[] }>;
  workspaceCi?(workspace: ChatWorkspace): Promise<import('./ci-status').WorkspaceCi>;
  create(inference: PublicInferenceConnection, storage: PublicS3Connection, workspace?: ChatWorkspace): ChatHandle;
  move(storage: PublicS3Connection, sessionId: string, workspace: ChatWorkspace | null): Promise<void>;
  restore(inference: PublicInferenceConnection, storage: PublicS3Connection, sessionId: string, reference: string): Promise<ChatHandle>;
}
declare global { interface Window { piWebExtension: PiWebRuntime } }
