import { sameWorkspace } from '@/chat/controller';
import type { WorkspacePickerProps } from './workspace-picker.types';

export function WorkspacePicker({ workspaces, selected, onSelect }: WorkspacePickerProps) {
  return <table aria-label="Authorized workspaces" className="w-full table-fixed border-collapse text-left text-sm text-foreground">
    <thead><tr className="border-b border-border text-muted-foreground">
      <th scope="col" className="p-2 font-medium">Workspace</th>
      <th scope="col" className="p-2 font-medium">Workspace store</th>
      <th scope="col" className="w-24 p-2 font-medium">Selection</th>
    </tr></thead>
    <tbody>{workspaces.map(workspace => {
      const active = sameWorkspace(workspace, selected);

      return <tr key={JSON.stringify(workspace)} className={`border-b border-border ${active ? 'bg-accent' : ''}`}>
        <td className="p-2 align-top [overflow-wrap:anywhere]">{workspace.workspace}</td>
        <td className="p-2 align-top [overflow-wrap:anywhere]">{workspace.repository}</td>
        <td className="p-2 align-top"><button type="button" aria-pressed={active}
          aria-label={`Select workspace ${workspace.workspace} in ${workspace.repository}`}
          onClick={() => onSelect(workspace)}
          className="min-h-11 rounded-md border border-border bg-card px-2 text-foreground focus-visible:outline-2 focus-visible:outline-foreground">
          {active ? 'Selected' : 'Select'}
        </button></td>
      </tr>;
    })}</tbody>
  </table>;
}
