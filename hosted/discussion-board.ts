import { DiscussionImageStore, imageSourceSchema, type ImageSource, type ImageBytes } from './discussion-images';
import type { BoardBridge } from './board-store';
import type { DiscussionAccess } from './discussion-context';
import { discussionAdmissionSchema, type DiscussionContext } from '../src/discussion-protocol';
import type { PublicS3Connection } from '../src/s3-protocol';

/** Application-owned live board authority. Saved references never grant membership. */
export class DiscussionBoards {
  private boards = new Map<string, { storage: string; scope: string; access: DiscussionAccess; close(): void }>();
  constructor(private bridge: BoardBridge) {}
  access(storage: string): DiscussionAccess | undefined {
    const boards = [...this.boards.values()].filter(board => board.storage === storage);

    if (!boards.length) return;

    const scope = boards[boards.length - 1].scope;

    return { scope, current: () => boards.some(board => board.scope === scope && board.access.current()), reauthorize: async input => {
      const admission = discussionAdmissionSchema.parse(input);

      // A device-local scope is not portable authority. Reconstruct it only
      // after EVERY exact saved source is authorized by the currently open
      // board, current selected profiles, scene membership and immutable bytes.
      for (const context of admission.contexts) {
        const board = this.boards.get(context.boardId);

        if (!board || board.scope !== scope || board.storage !== storage || !context.source) throw Error('Explicit current-board admission required');

        await board.access.read(context, 'original');
      }

      return { ...admission, scope };
    }, read: async (context, variant, signal) => {
      const board = this.boards.get(context.boardId);

      if (!board || board.scope !== scope || board.storage !== storage) throw Error('Exact board is not open under current authority');

      return board.access.read(context, variant, signal);
    } };
  }
  open(connection: PublicS3Connection, scope: string, boardId: string,
    crop: (image: ImageBytes, region: NonNullable<DiscussionContext['region']>) => Promise<ImageBytes>, chatConnection = connection) {
    if (!connection.allowRead || !connection.allowUpload) throw Error('Choose authorized readable/uploadable R2 storage');

    this.boards.get(boardId)?.close();
    let alive = true;
    let objects = new Map<string, string>();
    const sources = new Map<string, ImageSource>();
    const current = (): boolean => alive && this.boards.get(boardId)?.access === access;
    const member = async (source: ImageSource): Promise<boolean> => current() && objects.get(source.objectId) === source.objectRevision && sources.get(source.objectId)?.revision === source.revision;
    const store = new DiscussionImageStore(this.bridge, connection, current, member);
    const access: DiscussionAccess = store.access(scope, current, async context => {
      const source = sources.get(context.objectId);

      if (!source) throw Error('Exact board source unavailable');

      return source;
    }, crop);

    const close = () => { alive = false; store.dispose();

      if (this.boards.get(boardId)?.access === access) this.boards.delete(boardId); };

    this.boards.set(boardId, { storage: chatConnection.id + ':' + chatConnection.revision, scope, access, close });

    return {
      sources: () => structuredClone([...sources.values()]),
      read: (context: DiscussionContext, variant: 'original' | 'crop') => access.read(context, variant),
      prepareReplace: (values: ImageSource[], members: { objectId: string; objectRevision: string }[]) => {
        const parsed = values.map(value => imageSourceSchema.parse(value));

        if (!current() || parsed.some(value => value.boardId !== boardId)) throw Error('Invalid board source restoration');

        const nextObjects = new Map(members.map(value => [value.objectId, value.objectRevision]));
        const nextSources = parsed.filter(source => nextObjects.get(source.objectId) === source.objectRevision);

        return () => {
          if (!current()) throw Error('Board authority closed');

          objects = nextObjects; sources.clear();
          for (const source of nextSources) sources.set(source.objectId, source);
        };
      },
      restore: async (values: ImageSource[]) => {
        // References are admitted only against CURRENT scene membership. Reads
        // still verify selected profile, immutable key, digest and membership.
        const parsed = values.map(value => imageSourceSchema.parse(value));

        if (!current() || parsed.some(value => value.boardId !== boardId)) throw Error('Invalid board source restoration');

        for (const source of parsed) if (objects.get(source.objectId) === source.objectRevision) sources.set(source.objectId, source);
      },
      update: async (values: { objectId: string; objectRevision: string }[]) => {
        if (!current()) throw Error('Board authority closed');

        objects = new Map(values.map(value => [value.objectId, value.objectRevision]));
        // Image members publish immutable content identities, not editor pose
        // versions. Prune only deletion/source loss or changed pixel content.
        for (const [id, source] of sources) if (objects.get(id) !== source.objectRevision) sources.delete(id);
      },
      add: async (objectId: string, objectRevision: string, image: ImageBytes): Promise<DiscussionContext> => {
        if (!current() || objects.get(objectId) !== objectRevision) throw Error('Board selection changed');

        let source = sources.get(objectId);

        if (!source || source.objectRevision !== objectRevision) {
          source = await store.put({ boardId, objectId, objectRevision }, image);

          if (!current() || objects.get(objectId) !== objectRevision) throw Error('Board source changed during upload');

          sources.set(objectId, source);
        }

        return { boardId, objectId, objectRevision, source: { imageId: source.imageId, revision: source.revision } };
      },
      close,
    };
  }
}
