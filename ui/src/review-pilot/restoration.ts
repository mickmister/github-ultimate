import type { BoardDocument } from '../../../src/board-document';
import type { RestoreGuard } from './board-sync';

/** Shared production prepare phase. Never mutate scene/draft before async work settles. */
export async function prepareRestoration(document: BoardDocument, guard: RestoreGuard, catalog: {
  refresh(): Promise<void>;
  openCanonical(id: string): Promise<void>;
  applyScene?(): Promise<void>;
}, commit: () => void): Promise<() => void> {
  guard(); await catalog.refresh(); guard();
  const sessions = new Set([...document.links.map(link => link.sessionId), ...document.creations.map(value => value.sessionId), ...[document.draft, ...(document.failed ? [document.failed] : [])].flatMap(draft => draft.destination.kind === 'existing' ? [draft.destination.sessionId] : [])]);

  for (const id of sessions) { guard(); await catalog.openCanonical(id); guard(); }

  guard(); await catalog.applyScene?.(); guard();

  return () => { guard(); commit(); };
}
