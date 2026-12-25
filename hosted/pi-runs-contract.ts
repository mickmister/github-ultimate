import type { PublicS3Connection } from '../src/s3-protocol';
import type { HostedConnection } from '../src/hosted-protocol';
import type { ChatWorkspace } from './pi-chat-contract';
import type { ActionRun, ActionJob } from '../src/actions-protocol';

export type DefaultWorkspaceStore = { connectionId: string; installationId: number; repository: string; evidenceId: string; root: string };
export type RunChanges = { repository: string; base: string; candidate: string; fileCount: number; additions: number; deletions: number; commitCount?: number; reference?: string;
  files?: { path: string; status: string; binary: boolean; additions: number; deletions: number }[]; filesPartial?: boolean; patch?: string; patchUnavailable?: string };
export type RunRow = { schemaVersion: number; binding: { workspace: string; workspace_ref: string; thread?: string; bead?: string; process: string }; executionId: string; repository: string; reference: string;
  engineSha?: string; createdAt: string; task?: string; changes?: RunChanges; observedAt?: string;
  progress?: { status?: string; cycle?: number; currentStep?: string; nextStep?: string; candidate?: string };
  result?: { status?: string; delivery?: { status: string; url?: string }; analysis?: string; reviewUrl?: string; reviewRequestId?: string } };
export type RunDetail = { row: RunRow; inputs: Record<string, unknown>; resolved?: Record<string, unknown>; progress?: Record<string, unknown>; result?: Record<string, unknown>; analysis?: Record<string, unknown>;
  changes?: RunChanges; metadata?: ActionRun; jobs?: ActionJob[]; notices: string[] };

export function runActive(row: RunRow) {
  if (row.result?.analysis === 'running' || row.result?.analysis === 'pending') return true;

  if (row.result?.analysis === 'complete' || row.result?.analysis === 'failed') return false;

  return !['accepted', 'exhausted', 'uncertain'].includes(row.progress?.status ?? '');
}

export type RunsSetup = { current?: DefaultWorkspaceStore; connections: HostedConnection[]; evidence: PublicS3Connection[]; suggestedRepository?: string; error?: string };
export interface PiRuns {
  setup(): Promise<RunsSetup>;
  configure(value: DefaultWorkspaceStore): Promise<void>;
  list(workspace?: ChatWorkspace): Promise<{ rows: RunRow[]; workspaces: string[]; notices: string[] }>;
  detail(row: RunRow): Promise<RunDetail>;
  review(url: string): Promise<{ title: string; documents: { title: string; text: string }[]; forms: { title: string; text: string }[] }>;
  respond(url: string, comment: string, acknowledge: boolean): Promise<string>;
  evidence(row: RunRow, kind: 'spans' | 'chunks', token?: string): Promise<{ rows: Record<string, unknown>[]; next?: string; notice?: string }>;
}
