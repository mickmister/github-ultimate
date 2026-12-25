import { describe, expect, it, vi } from 'vitest';
import type { AppHooksV1, DocumentSnapshotDTO } from '../webapp/src/app-hooks/contracts';
import { createDocumentBrowserController } from '../webapp/src/features/documents/controller';

const connection = { id: 'connection-a', name: 'Personal App', account: 'owner', installationId: 123 };
const snapshot: DocumentSnapshotDTO = { id: 'snapshot-a', commit: 'a'.repeat(40), purpose: 'Research', documents: [{ id: 'note-a', path: 'notes/a.md', size: 5 }] };

function setup(navigation?: NonNullable<AppHooksV1['modules']['documents']['navigation']>) {
  const module = {
    version: 1 as const,
    connect: vi.fn(async () => [connection]),
    discover: vi.fn(async () => [{ id: 'workspace-a', hasDocuments: true }, { id: 'dolt-only', hasDocuments: false }]),
    open: vi.fn(async () => snapshot),
    read: vi.fn(async () => 'Hello'),
    dispose: vi.fn(),
    navigation,
  };
  const host: AppHooksV1 = { contractVersion: 1, modules: { documents: module } };
  const controller = createDocumentBrowserController(host);

  controller.actions.setRepository('example/workspace-storage');

  return { module, ...controller };
}

async function ready(controller: ReturnType<typeof setup>, expected = snapshot) {
  controller.actions.connect();
  await vi.waitFor(() => expect(controller.getSnapshot().canDiscover).toBe(true));
  controller.actions.discoverWorkspaces();
  await vi.waitFor(() => expect(controller.getSnapshot().workspaces).toHaveLength(2));
  controller.actions.selectWorkspace('workspace-a');
  controller.actions.browseDocuments();
  await vi.waitFor(() => expect(controller.getSnapshot().snapshot).toEqual(expected));
}

describe('document browser behavior independent of presentation', () => {
  it('opens and refreshes metadata without warming unopened documents, even with a legacy cache hook', async () => {
    const controller = setup();
    const extended = { ...snapshot, documents: [...snapshot.documents, { id: 'unopened', path: 'notes/unopened.md', size: 10 }, { id: 'form', path: 'review-requests/other/forms/decision.json', size: 20 }] };

    controller.module.open.mockResolvedValue(extended);
    const legacyCache = vi.fn(async () => {});

    Object.assign(controller.module, { cache: legacyCache });
    await ready(controller, extended);
    controller.actions.setQuery('unopened');
    expect(controller.module.read).not.toHaveBeenCalled();
    expect(legacyCache).not.toHaveBeenCalled();
    controller.actions.selectDocument('note-a');
    await vi.waitFor(() => expect(controller.getSnapshot().content).toBe('Hello'));
    controller.actions.refresh?.();
    await vi.waitFor(() => expect(controller.module.read).toHaveBeenCalledTimes(2));
    expect(controller.module.read.mock.calls).toEqual([['snapshot-a', 'note-a'], ['snapshot-a', 'note-a']]);
    expect(legacyCache).not.toHaveBeenCalled();
    controller.dispose();
  });

  it('opens the saved workspace and latest version of its last document without a Discover command', async () => {
    const saved = { connectionId: connection.id, installationId: 123, repository: 'owner/storage', workspace: 'workspace-a', documentId: 'old-object-id', documentPath: 'notes/a.md' };
    const navigation = { load: vi.fn(async () => saved), save: vi.fn(async () => {}), forget: vi.fn(async () => {}) };
    const controller = setup(navigation);

    controller.actions.connect();
    await vi.waitFor(() => expect(controller.getSnapshot().content).toBe('Hello'));
    expect(controller.module.discover).not.toHaveBeenCalled();
    expect(controller.module.open).toHaveBeenCalledWith(saved);
    expect(controller.getSnapshot()).toMatchObject({ repository: 'owner/storage', workspaceId: 'workspace-a', documentId: 'note-a', documentFullscreen: true });
    expect(navigation.save).toHaveBeenLastCalledWith({ ...saved, documentId: 'note-a' });
    controller.actions.forgetWorkspace?.();
    expect(navigation.forget).toHaveBeenCalledOnce();
    expect(controller.getSnapshot()).toMatchObject({ repository: '', snapshot: null, content: null });
  });

  it('does not replace an unavailable saved installation with a usable connection', async () => {
    const navigation = { load: vi.fn(async () => ({ connectionId: connection.id, installationId: 999, repository: 'owner/storage', workspace: 'workspace-a' })), save: vi.fn(async () => {}), forget: vi.fn(async () => {}) };
    const controller = setup(navigation);

    controller.actions.connect();
    await vi.waitFor(() => expect(controller.getSnapshot().error).toContain('no fallback'));
    expect(controller.module.open).not.toHaveBeenCalled();
    expect(navigation.save).not.toHaveBeenCalled();
  });

  const linked = { connection: connection.id, repository: 'owner/storage', workspace: 'workspace-a', documentId: 'note-a' };

  it('restores a cold document link through approved connections, discovery and verified reads', async () => {
    const controller = setup();

    controller.actions.openLocation(linked);
    await vi.waitFor(() => expect(controller.getSnapshot().content).toBe('Hello'));
    expect(controller.getSnapshot()).toMatchObject({ connectionId: connection.id, repository: 'owner/storage', workspaceId: 'workspace-a', documentId: 'note-a', documentFullscreen: true, documentMode: 'markdown' });
    expect(controller.module.open).toHaveBeenCalledWith({ connectionId: connection.id, installationId: connection.installationId, repository: 'owner/storage', workspace: 'workspace-a' });
    controller.actions.setQuery('a.md');
    controller.actions.setDocumentMode('source');
    controller.actions.openLocation({ ...linked, documentId: undefined });
    expect(controller.getSnapshot()).toMatchObject({ query: 'a.md', content: 'Hello', documentFullscreen: false, expandedFolders: ['notes'] });
    controller.actions.openLocation(linked);
    expect(controller.getSnapshot()).toMatchObject({ documentFullscreen: true, documentMode: 'source', content: 'Hello' });
    expect(controller.module.read).toHaveBeenCalledTimes(1);
    expect(controller.module.open).toHaveBeenCalledTimes(1);
  });

  it('opens a connection-free link with the sole approved connection and preserves history without refetching', async () => {
    const navigation = { load: vi.fn(async () => null), save: vi.fn(async () => {}), forget: vi.fn(async () => {}) };
    const controller = setup(navigation);
    const location = { ...linked, connection: undefined };

    controller.actions.openLocation(location);
    await vi.waitFor(() => expect(controller.getSnapshot().content).toBe('Hello'));
    expect(controller.module.open).toHaveBeenCalledWith({ connectionId: connection.id, installationId: 123, repository: 'owner/storage', workspace: 'workspace-a' });
    expect(navigation.save).toHaveBeenLastCalledWith({ connectionId: connection.id, installationId: 123, repository: 'owner/storage', workspace: 'workspace-a', documentId: 'note-a', documentPath: 'notes/a.md' });
    controller.actions.openLocation({ ...location, documentId: undefined });
    expect(controller.getSnapshot().documentFullscreen).toBe(false);
    controller.actions.openLocation(location);
    expect(controller.getSnapshot().documentFullscreen).toBe(true);
    expect(controller.module.read).toHaveBeenCalledTimes(1);
    expect(controller.module.open).toHaveBeenCalledTimes(1);
  });

  it('requires a connection ID for ambiguous links even when a connection was previously selected', async () => {
    const controller = setup();

    controller.module.connect.mockResolvedValue([connection, { ...connection, id: 'connection-b', installationId: 456 }]);
    controller.actions.openLocation(linked);
    await vi.waitFor(() => expect(controller.getSnapshot().content).toBe('Hello'));
    controller.module.open.mockClear(); controller.module.read.mockClear(); controller.module.discover.mockClear();
    controller.actions.openLocation({ ...linked, connection: undefined });
    await vi.waitFor(() => expect(controller.getSnapshot().error).toContain('more than one approved connection'));
    expect(controller.module.discover).not.toHaveBeenCalled();
    expect(controller.module.open).not.toHaveBeenCalled();
    expect(controller.module.read).not.toHaveBeenCalled();
    controller.actions.openLocation({ ...linked, connection: 'connection-b' });
    await vi.waitFor(() => expect(controller.getSnapshot().content).toBe('Hello'));
    expect(controller.module.open).toHaveBeenCalledWith({ connectionId: 'connection-b', installationId: 456, repository: 'owner/storage', workspace: 'workspace-a' });
  });

  it('reports missing approval for a connection-free link without attempting document requests', async () => {
    const controller = setup();

    controller.module.connect.mockResolvedValue([]);
    controller.actions.openLocation({ ...linked, connection: undefined });
    await vi.waitFor(() => expect(controller.getSnapshot().error).toContain('No approved signed-in connection'));
    expect(controller.module.discover).not.toHaveBeenCalled();
    expect(controller.module.open).not.toHaveBeenCalled();
  });

  it('rejects incomplete, unapproved and unavailable link scopes without substituting another connection', async () => {
    const controller = setup();

    controller.actions.openLocation({ documentId: 'note-a' });
    await vi.waitFor(() => expect(controller.getSnapshot().error).toContain('needs a valid repository and workspace'));
    expect(controller.module.connect).not.toHaveBeenCalled();
    controller.actions.openLocation({ ...linked, connection: 'another-device' });
    await vi.waitFor(() => expect(controller.getSnapshot().error).toContain('not approved'));
    expect(controller.getSnapshot().connections).toEqual([connection]);
    expect(controller.module.discover).not.toHaveBeenCalled();
    controller.actions.openLocation({ ...linked, workspace: 'missing' });
    await vi.waitFor(() => expect(controller.getSnapshot().error).toContain('workspace is unavailable'));
    expect(controller.module.open).not.toHaveBeenCalled();
    expect(controller.module.read).not.toHaveBeenCalled();
  });

  it('rejects missing documents without reading a different resource', async () => {
    const controller = setup();

    controller.actions.openLocation({ ...linked, documentId: 'missing' });
    await vi.waitFor(() => expect(controller.getSnapshot().error).toContain('not in this workspace snapshot'));
    expect(controller.getSnapshot().snapshot).toEqual(snapshot);
    expect(controller.module.read).not.toHaveBeenCalled();
  });

  it('stops stale deep-link restoration before it opens or reads the old scope', async () => {
    const controller = setup();
    let finish!: (value: { id: string; hasDocuments: boolean }[]) => void;

    controller.module.discover.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    controller.actions.openLocation(linked);
    await vi.waitFor(() => expect(controller.module.discover).toHaveBeenCalledTimes(1));
    controller.actions.openLocation({ ...linked, repository: 'new/storage' });
    await vi.waitFor(() => expect(controller.getSnapshot().content).toBe('Hello'));
    finish([{ id: 'workspace-a', hasDocuments: true }]);
    await Promise.resolve(); await Promise.resolve();
    expect(controller.getSnapshot()).toMatchObject({ repository: 'new/storage', content: 'Hello' });
    expect(controller.module.open).toHaveBeenCalledTimes(1);
    expect(controller.module.open).toHaveBeenCalledWith({ connectionId: connection.id, installationId: 123, repository: 'new/storage', workspace: 'workspace-a' });
    expect(controller.module.read).toHaveBeenCalledTimes(1);
  });

  it('cancels a pending linked workspace when history returns to the unscoped browser', async () => {
    const controller = setup();
    let finish!: (value: { id: string; hasDocuments: boolean }[]) => void;

    controller.module.discover.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    controller.actions.openLocation(linked);
    await vi.waitFor(() => expect(controller.module.discover).toHaveBeenCalledTimes(1));
    controller.actions.openLocation({});
    await vi.waitFor(() => expect(controller.getSnapshot().canDiscover).toBe(true));
    finish([{ id: 'workspace-a', hasDocuments: true }]);
    await Promise.resolve(); await Promise.resolve();
    expect(controller.getSnapshot()).toMatchObject({ snapshot: null, documentId: '', documentFullscreen: false, workspaceId: '' });
    expect(controller.module.open).not.toHaveBeenCalled();
    expect(controller.module.read).not.toHaveBeenCalled();
  });

  it('keeps expansion separate from reads, reveals selected ancestors and resets navigation on scope changes', async () => {
    const controller = setup();

    await ready(controller);
    controller.actions.setExpandedFolders(['notes', 'not-a-folder']);
    expect(controller.getSnapshot().expandedFolders).toEqual(['notes']);
    expect(controller.module.read).not.toHaveBeenCalled();
    controller.actions.setQuery('a.md');
    controller.actions.setExpandedFolders([]);
    controller.actions.setQuery('');
    expect(controller.getSnapshot().expandedFolders).toEqual(['notes']);
    controller.actions.setExpandedFolders([]);
    controller.actions.selectDocument('note-a');
    expect(controller.getSnapshot().expandedFolders).toEqual(['notes']);
    await vi.waitFor(() => expect(controller.getSnapshot().content).toBe('Hello'));
    controller.actions.setTreeAppearance({ density: 'compact', accent: 'teal' });
    controller.actions.selectWorkspace('');
    expect(controller.getSnapshot()).toMatchObject({ expandedFolders: [], snapshot: null, treeAppearance: { density: 'compact', accent: 'teal' } });
  });

  it('switches Markdown/source without another read and resets the mode for non-Markdown or a new scope', async () => {
    const controller = setup();
    const value = { ...snapshot, documents: [...snapshot.documents, { id: 'config', path: 'config.json', size: 2 }] };

    controller.module.open.mockResolvedValueOnce(value);
    await ready(controller, value);
    controller.actions.selectDocument('note-a');
    await vi.waitFor(() => expect(controller.getSnapshot().content).toBe('Hello'));
    expect(controller.getSnapshot()).toMatchObject({ documentMode: 'markdown', documentFullscreen: true });
    controller.actions.setDocumentMode('source');
    controller.actions.setDocumentMode('markdown');
    expect(controller.getSnapshot()).toMatchObject({ documentMode: 'markdown', content: 'Hello' });
    expect(controller.module.read).toHaveBeenCalledTimes(1);
    controller.actions.selectDocument('config');
    await vi.waitFor(() => expect(controller.getSnapshot().busy).toBe(false));
    controller.actions.setDocumentMode('markdown');
    expect(controller.getSnapshot().documentMode).toBe('source');
    controller.actions.setRepository('other/storage');
    expect(controller.getSnapshot()).toMatchObject({ documentMode: 'source', documentFullscreen: false, snapshot: null, content: null });
  });

  it('opens every selection fullscreen with the appropriate format and keeps browsing context on return', async () => {
    const controller = setup();

    await ready(controller);
    controller.actions.setQuery('a.md');
    controller.actions.selectDocument('note-a');
    expect(controller.getSnapshot()).toMatchObject({ documentMode: 'markdown', documentFullscreen: true, content: null });
    controller.actions.setDocumentFullscreen(false); // Returning while loading must not reopen the reader on completion.
    await vi.waitFor(() => expect(controller.getSnapshot().content).toBe('Hello'));
    expect(controller.getSnapshot()).toMatchObject({ documentFullscreen: false, documentId: 'note-a', query: 'a.md', expandedFolders: ['notes'] });
    controller.actions.setDocumentMode('source');
    controller.actions.setDocumentFullscreen(true);
    expect(controller.module.read).toHaveBeenCalledTimes(1);
    controller.actions.selectDocument('note-a');
    expect(controller.getSnapshot()).toMatchObject({ documentMode: 'markdown', documentFullscreen: true });
    controller.actions.selectDocument('unknown');
    expect(controller.getSnapshot().documentId).toBe('note-a');
  });

  it('guards commands, binds the selected installation, and rejects missing-document workspaces', async () => {
    const controller = setup();

    controller.actions.discoverWorkspaces(); controller.actions.browseDocuments();
    expect(controller.module.discover).not.toHaveBeenCalled(); expect(controller.module.open).not.toHaveBeenCalled();
    await ready(controller);
    expect(controller.module.open).toHaveBeenCalledWith({ connectionId: 'connection-a', installationId: 123, repository: 'example/workspace-storage', workspace: 'workspace-a' });
    controller.actions.selectWorkspace('dolt-only');
    controller.actions.browseDocuments();
    expect(controller.getSnapshot().canBrowse).toBe(false);
    expect(controller.module.open).toHaveBeenCalledTimes(1);
    controller.actions.setRepository('../invalid');
    expect(controller.getSnapshot().canDiscover).toBe(false);
  });

  it('ignores a discovery response after a repository change', async () => {
    const controller = setup();

    controller.actions.connect();
    await vi.waitFor(() => expect(controller.getSnapshot().canDiscover).toBe(true));
    let finish!: (value: { id: string; hasDocuments: boolean }[]) => void;

    controller.module.discover.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    controller.actions.discoverWorkspaces();
    controller.actions.setRepository('other/storage');
    finish([{ id: 'wrong-repository', hasDocuments: true }]);
    await Promise.resolve(); await Promise.resolve();
    expect(controller.getSnapshot()).toMatchObject({ repository: 'other/storage', workspaces: [], busy: false });
  });

  it('keeps only the latest document read and clears content on a failed retry', async () => {
    const controller = setup();

    controller.module.open.mockResolvedValueOnce({ ...snapshot, documents: [...snapshot.documents, { id: 'note-b', path: 'b.md', size: 5 }] });
    controller.actions.connect();
    await vi.waitFor(() => expect(controller.getSnapshot().canDiscover).toBe(true));
    controller.actions.discoverWorkspaces();
    await vi.waitFor(() => expect(controller.getSnapshot().workspaces).toHaveLength(2));
    controller.actions.selectWorkspace('workspace-a'); controller.actions.browseDocuments();
    await vi.waitFor(() => expect(controller.getSnapshot().snapshot).not.toBeNull());
    let finish!: (value: string) => void;

    controller.module.read.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    controller.actions.selectDocument('note-a');
    controller.actions.selectDocument('note-b');
    await vi.waitFor(() => expect(controller.getSnapshot().content).toBe('Hello'));
    finish('Stale contents');
    await Promise.resolve(); await Promise.resolve();
    expect(controller.getSnapshot()).toMatchObject({ documentId: 'note-b', content: 'Hello' });
    controller.module.read.mockRejectedValueOnce(new Error('Origin approval revoked'));
    controller.actions.selectDocument('note-b');
    await vi.waitFor(() => expect(controller.getSnapshot().error).toBe('Origin approval revoked'));
    expect(controller.getSnapshot().content).toBeNull();
  });

  it('stops updates when disposed while a request is pending', async () => {
    const controller = setup();
    let finish!: (value: typeof connection[]) => void;

    controller.module.connect.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const listener = vi.fn();

    controller.subscribe(listener);
    controller.actions.connect();
    const before = controller.getSnapshot();

    controller.dispose();
    listener.mockClear(); finish([connection]);
    await Promise.resolve(); await Promise.resolve();
    expect(controller.getSnapshot()).toBe(before);
    expect(listener).not.toHaveBeenCalled(); expect(controller.module.dispose).toHaveBeenCalledOnce();
  });
});
