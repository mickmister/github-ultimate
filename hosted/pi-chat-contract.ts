import type { PiChatRuntime } from '../shared/pi-chat-contract';
export * from '../shared/pi-chat-contract';
import type { ChatWorkspace, ChatHandle, ChatCatalog } from '../shared/pi-chat-contract';
import type { PublicInferenceConnection } from '../src/inference-protocol';
import type { PublicS3Connection } from '../src/s3-protocol';
import type { PreviewCatalog } from './preview-slots';
export interface PiWebRuntime extends PiChatRuntime {
  protocolVersion: 2;
  beads(workspace?: ChatWorkspace, connectionId?: string): import('./pi-beads').PiBeadsHandle | undefined;
  preferences(): Promise<import('../src/page-storage').HydratedPageStorage>;
  runs?(): Promise<import('./pi-runs-contract').PiRuns>;
  uploadClientDiagnostics?(storage: PublicS3Connection, pageId: string, data: import('../src/pi-telemetry-protocol').PiTelemetryData): Promise<{ url: string; key: string; size: number; versionId?: string }>;
  connections(): Promise<{ inference: PublicInferenceConnection[]; storage: PublicS3Connection[] }>;
  storageId(storage: PublicS3Connection): string;
  list(storage: PublicS3Connection): Promise<ChatCatalog>;
  importCopied(storage: PublicS3Connection): Promise<void>;
  previews(search: string): Promise<PreviewCatalog>;
  workspaceCi?(workspace: ChatWorkspace): Promise<import('./ci-status').WorkspaceCi>;
  create(inference: PublicInferenceConnection, storage: PublicS3Connection, workspace?: ChatWorkspace): ChatHandle;
  move(storage: PublicS3Connection, sessionId: string, workspace: ChatWorkspace | null): Promise<void>;
  restore(inference: PublicInferenceConnection, storage: PublicS3Connection, sessionId: string, reference: string): Promise<ChatHandle>;
}
declare global { interface Window { piWebExtension: PiWebRuntime } }
