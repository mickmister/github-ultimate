// Structural subset of hosted/pi-chat-contract.ts protocol 2. No SDK/runtime
// dependencies enter the independent Expo dependency graph.
export type Workspace = { repository: string; workspace: string };
export type Connection = { id: string; revision: string; name: string };
export type Inference = Connection & { model: string };
export type Storage = Connection & { allowRead: boolean; allowUpload: boolean };
export type SavedChat = { sessionId: string; reference: string; label: string; updatedAt: string; messageCount: number; workspace?: { repository: string; workspace: string } };
export type Snapshot = { sessionId?: string; reference?: string; title: string; messages: { role: string; content: unknown }[]; busy: boolean; dirty: boolean; saving?: boolean; saveError?: string; working?: boolean; phase: string; error?: string };
export type Handle = { snapshot(): Snapshot; subscribe(listener: () => void): () => void; send(text?: string, discussion?: { scope: string; contexts: readonly import('./composite-draft.ts').ContextReference[] }): Promise<void>; stop(): void; retrySave(): Promise<void> };
export type BoardImage = { base64: string; mimeType: 'image/png' | 'image/jpeg' | 'image/webp' };
export type BoardContext = import('./composite-draft.ts').ContextReference;
export type DiscussionBoard = { update(values: { objectId: string; objectRevision: string }[]): Promise<void>; add(objectId: string, objectRevision: string, image: BoardImage): Promise<BoardContext>; close(): void };
export type Runtime = { protocolVersion: 2; discussionBoard?(storage: Storage, scope: string, boardId: string, crop: (image: BoardImage, region: NonNullable<BoardContext['region']>) => Promise<BoardImage>): DiscussionBoard; workspaceFreeChat?: boolean; connections(): Promise<{ inference: Inference[]; storage: Storage[] }>; storageId(storage: Storage): string; list(storage: Storage): Promise<{ chats: SavedChat[] }>; workspaces?(): Promise<{ workspaces: Workspace[]; notices?: string[] }>; create(inference: Inference, storage: Storage, workspace?: Workspace): Handle; restore(inference: Inference, storage: Storage, id: string, reference: string): Promise<Handle> };
export type Persistence = { subscribeErrors?(listener: (error: Error) => void): () => void; getItem(key: string): string | null; setItem(key: string, value: string): void; removeItem(key: string): void };
export type Preview = { id: string; role: 'user' | 'assistant'; content: string };
