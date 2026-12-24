/** Plain references only. This module neither sends images nor owns a transcript. */
export type SourceImage = Readonly<{ imageId: string; revision: string }>;
export type ContextReference = Readonly<{
  boardId: string;
  objectId: string;
  objectRevision: string;
  source?: SourceImage;
  region?: Readonly<{ id: string; revision: string; x: number; y: number; width: number; height: number }>;
}>;
export type DiscussionDestination = Readonly<
  { kind: 'new'; creationId: string } |
  { kind: 'existing'; scope: string; sessionId: string }
>;
export type CompositeDraft = Readonly<{
  text: string;
  contexts: readonly ContextReference[];
  destination: DiscussionDestination;
  revision: number;
}>;
const identity = (value: string) => typeof value === 'string' && value.length > 0 && value.length <= 2048;

export function contextIdentity(context: ContextReference): string {
  if (![context.boardId, context.objectId, context.objectRevision].every(identity) ||
    (context.source && ![context.source.imageId, context.source.revision].every(identity))) throw Error('Invalid context identity');

  const r = context.region;

  if (r && (!context.source || ![r.id, r.revision].every(identity) ||
    ![r.x, r.y, r.width, r.height].every(Number.isFinite) || r.x < 0 || r.y < 0 || r.width <= 0 || r.height <= 0)) throw Error('Invalid source-local region');

  return JSON.stringify([context.boardId, context.objectId, context.objectRevision,
    context.source?.imageId, context.source?.revision, r && [r.id, r.revision, r.x, r.y, r.width, r.height]]);
}

/** Explicit edits only: selection changes have no relationship to this state. */
export function compositeDraft(text: string, contexts: readonly ContextReference[], destination: DiscussionDestination, revision = 0): CompositeDraft {
  if (typeof text !== 'string' || text.length > 128 * 1024 || contexts.length > 100 || !Number.isSafeInteger(revision) || revision < 0) throw Error('Invalid composite draft');

  if (destination.kind === 'new' ? !identity(destination.creationId) : destination.kind !== 'existing' || !identity(destination.scope) || !identity(destination.sessionId)) throw Error('Explicit destination required');

  contexts.forEach(contextIdentity);

  // Own the values so callers cannot retarget an already captured draft by mutation.
  return structuredClone({ text, contexts, destination, revision });
}

export function editCompositeDraft(draft: CompositeDraft, edit: Partial<Pick<CompositeDraft, 'text' | 'contexts' | 'destination'>>): CompositeDraft {
  return compositeDraft(edit.text ?? draft.text, edit.contexts ?? draft.contexts, edit.destination ?? draft.destination, draft.revision + 1);
}
