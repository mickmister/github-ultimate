import type { Workspace } from '@/chat/contracts';

export type WorkspacePickerProps = { workspaces: Workspace[]; selected?: Workspace; onSelect: (workspace: Workspace) => void };
