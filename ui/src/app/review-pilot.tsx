import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppState, BackHandler, Keyboard, Platform, Pressable, ScrollView, Share, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { useRouter } from 'expo-router';
import { PILOT_KEY, MAX_DRAFT_BYTES, parseDraft } from '@/review-pilot/model';
import { useConversations } from '@/chat/provider';
import { DiscussionState } from '@/chat/discussion-state';
import { DiscussionPanel, DiscussionContext } from '@/review-pilot/discussion-panel';
import { prepareRestoration } from '@/review-pilot/restoration';
import { InitialScene } from '@/review-pilot/initial-scene';
import { ContextPreview, type ContextPixels } from '@/review-pilot/context-preview';
import { PixelQueue } from '@/review-pilot/pixel-queue';
import { BoardSync, type RestoreGuard } from '@/review-pilot/board-sync';
import { boardDocumentSchema, type BoardDocument } from '../../../src/board-document';
import type { DiscussionBoard } from '@/chat/contracts';
import type { ContextReference } from '@/chat/composite-draft';
import type { BoardMember, BoardSelection, PixelRequest } from '@/review-pilot/discussion-boundary';

const ReviewBoard = lazy(() => import('@/review-pilot/board-dom'));
const BOARD_KEY = 'alohak.board-identity.v1';
const localKey = (id: string) => `alohak.board-document.v2:${id}`;
const fg = { color: '#edf2fc' };
const button = { minHeight: 44, justifyContent: 'center' as const, paddingHorizontal: 8 };

export default function ReviewPilotScreen() {
  const router = useRouter();
  const controller = useConversations();
  const { width } = useWindowDimensions();
  const wide = width >= 900;
  const [discussion] = useState(() => new DiscussionState(controller, { kind: 'new', creationId: crypto.randomUUID() }));
  const discussionVersion = useSyncExternalStore(discussion.subscribe, discussion.getVersion, discussion.getVersion);
  const [boardId, setBoardId] = useState('');
  const [identityInput, setIdentityInput] = useState('');
  const [panel, setPanel] = useState(false);
  const [viewed, setViewed] = useState<string>();
  const [contextPreview, setContextPreview] = useState<ContextReference[]>([]);
  const [preview, setPreview] = useState<ContextPixels>();
  const [previewOwner] = useState(() => new ContextPreview(setPreview));
  const [focusReturn, setFocusReturn] = useState(0);
  const [boardProfile, setBoardProfile] = useState('');
  const [foreground, setForeground] = useState(AppState.currentState !== 'background');
  const [restoreScene, setRestoreScene] = useState<{ id: string; raw: string }>();
  const [error, setError] = useState('');
  const [syncStatus, setSyncStatus] = useState<{ key: string; text: string }>();
  const board = useRef<DiscussionBoard | undefined>(undefined);
  const sync = useRef<BoardSync | undefined>(undefined);
  const scene = useRef('');
  const initialScene = useRef(new InitialScene());
  const liveBoardId = useRef(boardId);

  useLayoutEffect(() => { liveBoardId.current = boardId; initialScene.current.invalidate(); }, [boardId]);
  const restored = useRef<BoardDocument | undefined>(undefined);
  const sceneApplication = useRef<{ id: string; guard: RestoreGuard; commit(values: BoardMember[]): void; resolve(): void; reject(error: Error): void } | undefined>(undefined);
  // Cancellation is retained until the originating DOM callback observes it.
  // A newer application's acknowledgement must never inherit that outcome.
  const cancelledApplications = useRef(new Set<string>());
  const onRestoreFailed = useCallback(async (id: string, error: string) => {
    cancelledApplications.current.delete(id);

    if (sceneApplication.current?.id === id) sceneApplication.current.reject(Error(error));
  }, []);
  const onRestoreReady = useCallback(async (id: string) => {
    const pending = sceneApplication.current;

    if (!pending || pending.id !== id) return false;

    try { pending.guard();

      return true; } catch (error) { pending.reject(error as Error);

      return false; }
  }, []);
  const onRestoreApplied = useCallback(async (id: string, _raw: string, values: BoardMember[]) => {
    const pending = sceneApplication.current;

    if (cancelledApplications.current.delete(id) || !pending || pending.id !== id) return false;

    try {
      pending.guard();
      const finished = new Promise<void>((resolve, reject) => { pending.resolve = resolve; pending.reject = reject; });

      pending.commit(values);
      await finished;

      return true;
    } catch (error) { pending.reject(error as Error);

      return false; }
  }, []);
  const localReady = useRef(false);
  const localLoaded = useRef('');
  const authority = useRef(0);
  const members = useRef<BoardMember[]>([]);
  const [pixelRequest, setPixelRequest] = useState<PixelRequest>();
  const pixelQueue = useRef<PixelQueue | undefined>(undefined);
  const scope = controller.scope;
  const storage = controller.storage;
  const sourceStorageSnapshot = JSON.stringify(controller.connections.storage.find(value => value.id === boardProfile && value.allowRead && value.allowUpload && value.allowOverwrite));
  // Catalog polling returns fresh objects for unchanged profiles. Authority owns
  // the complete public profile value, not the transport object's allocation.
  // Include every field (revision, grants and permissions too): real changes
  // still replace/dispose the owner and invalidate any pending restoration.
  const sourceStorage = useMemo(() => sourceStorageSnapshot ? JSON.parse(sourceStorageSnapshot) as typeof controller.connections.storage[number] : undefined, [sourceStorageSnapshot]);
  const imageStorage = sourceStorage || storage;
  const chatIdentity = storage && controller.runtime?.storageId(storage);
  const sourceIdentity = imageStorage && controller.runtime?.storageId(imageStorage);
  const invalidateAuthority = useCallback(() => {
    // These are mutable operation owners, not rendered nodes: invalidate the
    // operation current at cancellation time, including one begun since setup.
    authority.current++;
    sceneApplication.current?.reject(Error('Board lifecycle or authority changed'));
    previewOwner.clear(); sync.current?.suspend();
  }, [previewOwner]);

  useEffect(() => { invalidateAuthority();

    return invalidateAuthority; }, [boardId, scope, sourceIdentity, foreground, invalidateAuthority]);
  const close = useCallback(() => { Keyboard.dismiss(); setPanel(false); setFocusReturn(value => value + 1); }, []);

  useEffect(() => {
    let active = true;

    void AsyncStorage.getItem(BOARD_KEY).then(async saved => {
      const id = saved || crypto.randomUUID();

      if (!/^[a-f0-9-]{36}$/i.test(id)) throw Error('Invalid saved board identity; local pilot retained');

      if (!saved) await AsyncStorage.setItem(BOARD_KEY, id);

      if (active) { setBoardId(id); setIdentityInput(id); }
    }).catch(failure => setError(String(failure)));

    return () => { active = false; };
  }, []);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => { setForeground(state === 'active'); });
    const visibility = () => setForeground(document.visibilityState === 'visible');

    if (Platform.OS === 'web') document.addEventListener('visibilitychange', visibility);

    return () => { subscription.remove();

      if (Platform.OS === 'web') document.removeEventListener('visibilitychange', visibility); };
  }, []);
  useEffect(() => {
    if (!panel) return;

    const back = BackHandler.addEventListener('hardwareBackPress', () => { close();

      return true; });

    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); close(); } };

    if (Platform.OS === 'web') window.addEventListener('keydown', escape);

    return () => { back.remove();

      if (Platform.OS === 'web') window.removeEventListener('keydown', escape); };
  }, [panel, close]);
  useEffect(() => {
    if (!boardId || !storage || !imageStorage || !scope || !foreground || !controller.runtime?.discussionBoard) return;

    const queue = new PixelQueue(setPixelRequest);

    pixelQueue.current = queue;
    const current = controller.runtime.discussionBoard(imageStorage, scope, boardId, (image, region) => queue.request(image, region), storage);

    board.current = current;
    void current.update(members.current).then(() => {
      const saved = restored.current;

      if (saved && saved.sourceStorage === sourceIdentity) return current.restore(saved.sources);
    }).catch(failure => setError(String(failure)));

    return () => {
      // Preserve exact sources across suspend/scope changes, but never their authority.
      if (restored.current) restored.current = { ...restored.current, sources: current.sources() };

      current.close(); board.current = undefined;
      queue.close();

      if (pixelQueue.current === queue) pixelQueue.current = undefined;
    };
  }, [boardId, controller, scope, storage, imageStorage, sourceIdentity, foreground]);
  useEffect(() => {
    if (!boardId || !sourceStorage || !controller.runtime?.boardStore) return;

    const key = JSON.stringify([boardId, controller.runtime.storageId(sourceStorage)]);

    const publish = () => { if (sync.current === owner) setSyncStatus({ key, text: owner.status }); };

    const owner = new BoardSync(controller.runtime.boardStore(sourceStorage, boardId), publish, key);

    sync.current = owner;
    // Publish the initial external snapshot too; no mutation/poll is required.
    queueMicrotask(publish);

    return () => { owner.dispose();

      if (sync.current === owner) sync.current = undefined; };
  }, [boardId, sourceStorage, controller]);
  useEffect(() => { if (foreground) sync.current?.resume(); else sync.current?.suspend(); }, [foreground]);
  const editIdentity = useRef(0);
  const restoreOperation = useRef(0);
  const committing = useRef(false);

  useEffect(() => discussion.subscribe(() => { if (!committing.current) { editIdentity.current++; sync.current?.edited(); } }), [discussion]);
  const prepareApply = useCallback(async (document: BoardDocument, remote: boolean, remoteGuard: RestoreGuard = () => {}) => {
    const generation = authority.current, edit = editIdentity.current, operation = ++restoreOperation.current;

    const guard = () => {
      remoteGuard();

      if (generation !== authority.current || operation !== restoreOperation.current) throw Error('Current board authority or restoration changed; recovery retained');

      if (edit !== editIdentity.current) throw Error('Local edits changed during restoration; recovery retained');
    };

    document = boardDocumentSchema.parse(document); parseDraft(document.scene);

    if (document.chatStorage !== chatIdentity || document.sourceStorage !== sourceIdentity) throw Error('Select the matching logical chat and board/source storage profiles; saved refs do not grant authority');

    const commitDiscussion = discussion.prepareRestore(document, chatIdentity!);
    const currentBoard = board.current;

    // Validate sources (including board binding) before any DOM mutation.
    currentBoard?.prepareReplace(document.sources, []);
    const settleInitial = initialScene.current.prepare();
    let committed = false;

    const commitHost = (values: BoardMember[]) => {
      guard();

      if (currentBoard !== board.current) throw Error('Source authority changed');

      const commitSources = currentBoard?.prepareReplace(document.sources, values);

      committing.current = true;

      try { commitDiscussion(); commitSources?.(); } finally { committing.current = false; }

      restored.current = document; scene.current = document.scene;
      setContextPreview([]); previewOwner.clear(); committed = true;
      // This guarded commit supersedes every initial load, including one begun
      // during preparation. A cancelled operation only releases its own hold.
      initialScene.current.invalidate(); settleInitial(true);
    };

    let staged: { id: string; values: BoardMember[] } | undefined;
    let applicationId: string | undefined;

    const cancelApplication = (error: unknown) => {
      settleInitial(false);

      if (applicationId && sceneApplication.current?.id === applicationId) {
        cancelledApplications.current.add(applicationId);
        sceneApplication.current.reject(error instanceof Error ? error : Error(String(error))); sceneApplication.current = undefined;
      }
    };

    let prepared: () => void;

    try { prepared = await prepareRestoration(document, guard, {
      refresh: () => controller.refreshCatalog(),
      openCanonical: async id => { const chat = controller.catalog.find(value => value.sessionId === id);

          if (chat) await controller.open(chat, false); },
      applyScene: async () => {
        if (!remote) return;

        if (sceneApplication.current) {
          cancelledApplications.current.add(sceneApplication.current.id);
          sceneApplication.current.reject(Error('Restoration superseded'));
        }

        const id = crypto.randomUUID();

          applicationId = id;
        await new Promise<void>((ready, failed) => {
          sceneApplication.current = { id, guard, commit: values => { staged = { id, values }; ready(); }, resolve: () => {}, reject: failed };
          // The callback remains pending in the DOM until the final host commit.
          setRestoreScene({ id, raw: document.scene });
        });
      },
    }, () => {
      if (!committed) commitHost(staged?.values || members.current);

      if (staged) members.current = staged.values;

      if (sceneApplication.current && sceneApplication.current.id === applicationId) {
        sceneApplication.current.resolve(); sceneApplication.current = undefined;
      }
      // Source authority is reconstructed by onMembers from the mounted restored
      // scene, never against membership left over from the previous scene.
    }); } catch (error) {
      cancelApplication(error);

      throw error;
    }

    return Object.assign(() => {
      try { prepared(); } catch (error) { cancelApplication(error);

        throw error; }
    }, { cancel: cancelApplication });
  }, [chatIdentity, sourceIdentity, controller, discussion, previewOwner]);
  const apply = useCallback(async (document: BoardDocument, remote: boolean) => { const commit = await prepareApply(document, remote);

    commit(); }, [prepareApply]);

  useEffect(() => {
    if (!boardId || !chatIdentity || !sourceIdentity || localLoaded.current === `${boardId}:${chatIdentity}:${sourceIdentity}`) return;

    let active = true;

    localReady.current = false;
    void AsyncStorage.getItem(localKey(boardId)).then(async raw => {
      if (!active) return;

      if (raw) await apply(boardDocumentSchema.parse(JSON.parse(raw)), true);

      if (!active) return;

      localLoaded.current = `${boardId}:${chatIdentity}:${sourceIdentity}`; localReady.current = true;
    }).catch(failure => { if (active) setError(`Local recovery retained, not overwritten: ${String(failure)}`); });

    return () => { active = false; };
  }, [boardId, chatIdentity, sourceIdentity, apply]);
  const capture = useCallback((): BoardDocument => {
    if (!scene.current || !chatIdentity || !sourceIdentity) throw Error('Choose current authorized connections and load the board first');

    return boardDocumentSchema.parse({ version: 2, scene: scene.current, chatStorage: chatIdentity, sourceStorage: sourceIdentity, sources: board.current?.sources() || restored.current?.sources || [], ...discussion.export(chatIdentity) });
  }, [chatIdentity, sourceIdentity, discussion]);
  // Local recovery is separate from the legacy scene key; never destroy old pilot data.
  const localWrite = useRef(Promise.resolve());
  const retainLocal = useCallback(async () => {
    if (!localReady.current || !boardId || !chatIdentity || !scene.current) return;

    // Capture synchronously before queuing storage, preserving edit ordering.
    // An async persistence operation reports validation and I/O failures alike.
    const value = capture();

    restored.current = value;
    localWrite.current = localWrite.current.then(() => AsyncStorage.setItem(localKey(boardId), JSON.stringify(value))).catch(failure => setError(String(failure)));
    await localWrite.current;
  }, [boardId, chatIdentity, capture]);

  useEffect(() => { void retainLocal().catch(failure => setError(String(failure))); }, [discussionVersion, retainLocal]);
  const onPixels = useCallback(async (id: string, base64: string, failure: string) => {
    pixelQueue.current?.complete(id, base64, failure);
  }, []);
  const onMembers = useCallback(async (values: BoardMember[]) => {
    previewOwner.clear(); members.current = values; await board.current?.update(values);
    const saved = restored.current;

    if (saved && saved.sourceStorage === sourceIdentity) await board.current?.restore(saved.sources);
  }, [sourceIdentity, previewOwner]);
  const selectionOperation = useRef(0);
  const onAddContext = useCallback(async (selection: BoardSelection) => {
    const operation = ++selectionOperation.current;

    previewOwner.clear();
    const current = board.current;

    if (!current || !scope) throw Error('Choose inference, chat storage and workspace in Conversations first.');

    if (!members.current.some(member => member.objectId === selection.objectId && member.objectRevision === selection.objectRevision)) throw Error('Selection changed');

    const context = selection.image ? await current.add(selection.objectId, selection.objectRevision, selection.image) : { boardId, objectId: selection.objectId, objectRevision: selection.objectRevision };

    if (operation !== selectionOperation.current || current !== board.current || scope !== controller.scope) throw Error('Discussion scope changed');

    const reference = selection.region ? { ...context, region: { ...selection.region, id: crypto.randomUUID(), revision: '1' } } : context;

    editIdentity.current++; sync.current?.edited(); discussion.add(reference); setContextPreview([reference]);
    void previewOwner.show(current, reference);
    setPanel(true);
  }, [boardId, controller, discussion, scope, previewOwner]);
  const onOpenDiscussion = useCallback(async (selection?: BoardSelection) => {
    const operation = ++selectionOperation.current, generation = authority.current;

    previewOwner.clear();

    if (selection) {
      const links = discussion.links.filter(link => link.storage === chatIdentity && link.context.objectId === selection.objectId && link.context.objectRevision === selection.objectRevision);

      if (!links.length) throw Error('No linked discussion for this exact object yet. Add context and Send explicitly.');

      const link = links[links.length - 1], chat = controller.catalog.find(value => value.sessionId === link.sessionId);

      if (!chat) throw Error('Linked conversation is not in the current authorized catalog');

      await controller.open(chat, false);

      if (operation !== selectionOperation.current || generation !== authority.current) return;

      setViewed(chat.sessionId); setContextPreview([link.context]);
      void previewOwner.show(board.current, link.context);
    }

    setPanel(true);
  }, [chatIdentity, controller, discussion, previewOwner]);
  const loadDraft = useCallback(async (board: string) => {
    if (board !== liveBoardId.current) throw Error('Initial board changed');

    const id = initialScene.current.begin(board);
    const raw = await AsyncStorage.getItem(PILOT_KEY);

    return { id, raw };
  }, []);
  const onInitialScene = useCallback(async (id: string, board: string, raw: string) => {
    if (board !== liveBoardId.current) return false;

    parseDraft(raw);

    return initialScene.current.publish(id, board, () => {
      if (board !== liveBoardId.current || sceneApplication.current) return false;

      scene.current = raw;

      return true;
    });
  }, []);
  const onScene = useCallback(async (raw: string) => { parseDraft(raw); initialScene.current.invalidate(); scene.current = raw; editIdentity.current++; sync.current?.edited(); }, []);
  const saveDraft = useCallback(async (raw: string) => {
    if (new TextEncoder().encode(raw).length > MAX_DRAFT_BYTES) throw Error('Pilot draft is too large.');

    initialScene.current.invalidate();
    await AsyncStorage.setItem(PILOT_KEY, raw); scene.current = raw;

    if (localReady.current && boardId && chatIdentity) { const value = capture();

      restored.current = value; await AsyncStorage.setItem(localKey(boardId), JSON.stringify(value)); }
  }, [boardId, chatIdentity, capture]);

  const editDraft = (patch: Parameters<DiscussionState['edit']>[0]) => { editIdentity.current++; sync.current?.edited(); discussion.edit(patch); };

  const run = (work: () => Promise<unknown>) => { void work().catch(failure => setError(String(failure))); };

  return <View style={{ flex: 1, minHeight: 0, flexDirection: 'row', backgroundColor: '#161b26' }}>
    <View style={{ flex: 1, minWidth: 0 }} accessibilityElementsHidden={panel && !wide} importantForAccessibility={panel && !wide ? 'no-hide-descendants' : 'auto'}>
      {boardId && <Suspense fallback={<View accessibilityLabel="Loading review board" />}>
        <ReviewBoard loadDraft={loadDraft} saveDraft={saveDraft} onScene={onScene} onInitialScene={onInitialScene} restoreScene={restoreScene} restorationBoard={boardId} restorationScope={JSON.stringify([boardId, scope, sourceIdentity, foreground])} onRestoreFailed={onRestoreFailed} onRestoreReady={onRestoreReady} onRestoreApplied={onRestoreApplied} onOpenDiscussion={onOpenDiscussion} onNavigate={async () => router.push('/')} focusReturn={focusReturn} onMembers={onMembers} onAddContext={onAddContext} pixelRequest={pixelRequest} onPixels={onPixels} dom={{ scrollEnabled: false, style: { flex: 1 } }} />
      </Suspense>}
    </View>
    {panel && <View accessibilityLabel="Discussion drawer" accessibilityViewIsModal={!wide} onAccessibilityEscape={close} style={{ ...(wide ? { width: 440 } : { position: 'absolute', right: 0, top: 0, bottom: 0, width: Math.min(width, 440) }), backgroundColor: '#161b26', borderLeftWidth: 1, borderColor: '#42516b', minHeight: 0 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}><Text style={[fg, { padding: 12 }]}>Board discussion</Text><Pressable accessibilityRole="button" style={button} onPress={close}><Text style={fg}>Close discussion</Text></Pressable></View>
      <DiscussionContext sessionId={viewed} contexts={contextPreview.length ? contextPreview : discussion.draft.contexts} preview={preview} />
      <ScrollView keyboardShouldPersistTaps="handled" style={{ maxHeight: 310 }} contentContainerStyle={{ padding: 8, gap: 6 }} accessibilityLabel="Discussion composer">
        <Text style={fg}>Discussion · {discussion.draft.contexts.length} ordered contexts · unsent until Send</Text>
        <ScrollView horizontal><Pressable accessibilityRole="button" style={button} onPress={() => editDraft({ destination: { kind: 'new', creationId: crypto.randomUUID() } })}><Text style={fg}>New conversation{discussion.draft.destination.kind === 'new' ? ' ✓' : ''}</Text></Pressable>{[...new Map([...controller.catalog, ...[...controller.entries.values()].map(entry => entry.chat)].map(chat => [chat.sessionId, chat])).values()].map(chat => <View key={chat.sessionId}><Pressable accessibilityRole="button" style={button} accessibilityLabel={`Destination: ${chat.label}`} onPress={() => { editDraft({ destination: { kind: 'existing', scope, sessionId: chat.sessionId } }); run(() => controller.open(chat, false)); }}><Text style={fg}>{chat.label}{discussion.draft.destination.kind === 'existing' && discussion.draft.destination.sessionId === chat.sessionId ? ' ✓' : ''}</Text></Pressable><Pressable accessibilityRole="button" style={button} accessibilityLabel={`Open discussion: ${chat.label}`} onPress={() => { setViewed(chat.sessionId); previewOwner.clear(); const contexts = discussion.links.filter(link => link.sessionId === chat.sessionId).map(link => link.context);

          setContextPreview(contexts); void previewOwner.show(board.current, contexts[0]); run(() => controller.open(chat, false)); }}><Text style={fg}>Open discussion</Text></Pressable></View>)}</ScrollView>
        <ScrollView horizontal>{discussion.draft.contexts.map((context, index) => <Pressable key={`${index}:${context.objectId}`} style={button} accessibilityRole="button" accessibilityLabel={`Remove context ${index + 1}`} onPress={() => editDraft({ contexts: discussion.draft.contexts.filter((_, i) => i !== index) })}><Text style={fg}>{index + 1}. {context.objectId}{context.region ? ' (crop + original)' : ''} ×</Text></Pressable>)}</ScrollView>
        <TextInput accessibilityLabel="Discussion comment" placeholder="Comment on the selected context" placeholderTextColor="#b1bed3" multiline value={discussion.draft.text} onChangeText={text => editDraft({ text })} style={{ color: '#edf2fc', borderWidth: 1, borderColor: '#718096', padding: 8, minHeight: 44, maxHeight: 80 }} />
        <View style={{ flexDirection: 'row', gap: 8 }}><Pressable accessibilityRole="button" style={button} disabled={discussion.pending || !scope} onPress={() => run(async () => { await discussion.send(); const latest = discussion.links[discussion.links.length - 1];

          if (latest) setViewed(latest.sessionId); })}><Text style={fg}>{discussion.pending ? 'Sending discussion…' : 'Send discussion'}</Text></Pressable><Pressable accessibilityRole="button" style={button} onPress={() => editDraft({ contexts: [] })}><Text style={fg}>Clear contexts</Text></Pressable></View>
        {discussion.failed && <Pressable accessibilityRole="button" style={button} onPress={() => { const failed = discussion.failed;

          if (failed) editDraft({ text: failed.text, contexts: failed.contexts, destination: failed.destination }); }}><Text style={fg}>Restore captured failed draft (replaces current edits explicitly)</Text></Pressable>}
        {(discussion.error || error) && <Text accessibilityRole="alert" style={fg}>{discussion.error || error}</Text>}
        {[...controller.entries.values()].map(entry => <View key={entry.chat.sessionId}><Text style={fg}>{entry.chat.label}: {entry.snapshot?.busy ? 'Working' : entry.snapshot?.error || entry.error || entry.snapshot?.phase || 'Ready'}</Text><Pressable accessibilityRole="button" style={button} onPress={() => controller.stopSession(entry.chat.sessionId)}><Text style={fg}>Stop {entry.chat.label}</Text></Pressable></View>)}
        <Text style={fg}>Board identity (share with an authorized device): {boardId}</Text>
        <Pressable accessibilityRole="button" style={button} onPress={() => run(async () => { await Share.share({ message: `Board ${boardId}. Open with your own authorized matching logical storage profiles; this identity grants no access.` }); })}><Text style={fg}>Share board identity (no credentials)</Text></Pressable>
        <TextInput accessibilityLabel="Open board identity" value={identityInput} onChangeText={setIdentityInput} style={{ color: '#edf2fc', borderWidth: 1, borderColor: '#718096', minHeight: 44 }} />
        <Pressable accessibilityRole="button" style={button} onPress={() => run(async () => { if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(identityInput)) throw Error('Enter an exact board UUID');

          if (scene.current && chatIdentity) await AsyncStorage.setItem(`alohak.board-recovery:${boardId}`, JSON.stringify(capture()));

          initialScene.current.invalidate(); authority.current++; sync.current?.suspend(); previewOwner.clear(); sceneApplication.current?.reject(Error('Board identity changed')); localReady.current = false; await AsyncStorage.setItem(BOARD_KEY, identityInput); setBoardId(identityInput); restored.current = undefined; })}><Text style={fg}>Select shared board identity (then reload explicitly)</Text></Pressable>
        <Text style={fg}>Board storage — separate explicit read/upload/overwrite authority</Text>
        {controller.connections.storage.filter(value => value.allowRead && value.allowUpload && value.allowOverwrite).map(value => <Pressable key={value.id} accessibilityRole="button" style={button} onPress={() => { authority.current++; sync.current?.suspend(); previewOwner.clear(); sceneApplication.current?.reject(Error('Board profile changed')); setBoardProfile(value.id); }}><Text style={fg}>Board profile: {value.name}{boardProfile === value.id ? ' ✓' : ''}</Text></Pressable>)}
        <Text style={fg}>{(syncStatus?.key === JSON.stringify([boardId, sourceIdentity]) && syncStatus.text) || 'Select an already-authorized board profile. No permissions are enabled automatically.'}</Text>
        <Pressable accessibilityRole="button" style={button} onPress={() => run(async () => { if (!sync.current) throw Error('Select board storage');

          const owner = sync.current;

          await owner.load(async (document, guard) => { guard(); const generation = authority.current, edit = editIdentity.current; const recovery = JSON.stringify(capture());

            await AsyncStorage.setItem(`alohak.board-recovery:${boardId}`, recovery); guard();

            if (generation !== authority.current || edit !== editIdentity.current) throw Error('Local state changed while retaining recovery');

            return prepareApply(document, true, guard); }); })}><Text style={fg}>Reload remote board (retain local recovery)</Text></Pressable>
        <Pressable accessibilityRole="button" style={button} onPress={() => run(async () => { if (!sync.current) throw Error('Select board storage');

          await sync.current.save(capture()); })}><Text style={fg}>Save full board conditionally</Text></Pressable>
        <Pressable accessibilityRole="button" style={button} onPress={() => run(async () => { await sync.current?.reconcile(); })}><Text style={fg}>Reconcile uncertain write (read only)</Text></Pressable>
        <Pressable accessibilityRole="button" style={button} onPress={() => run(async () => { const raw = await AsyncStorage.getItem(localKey(boardId));

          if (!raw) throw Error('No local full-board recovery');

          await apply(boardDocumentSchema.parse(JSON.parse(raw)), true); sync.current?.edited(); })}><Text style={fg}>Restore local full-board recovery</Text></Pressable>
        <Pressable accessibilityRole="button" style={button} onPress={() => run(async () => { const raw = await AsyncStorage.getItem(`alohak.board-recovery:${boardId}`);

          if (!raw) throw Error('No pre-reload recovery retained');

          await apply(boardDocumentSchema.parse(JSON.parse(raw)), true); sync.current?.edited(); })}><Text style={fg}>Restore pre-reload conflict recovery</Text></Pressable>
        <Pressable accessibilityRole="button" style={button} onPress={() => { sync.current?.resume(); }}><Text style={fg}>Resume board polling safely</Text></Pressable>
      </ScrollView>
      <DiscussionPanel hideContext sessionId={viewed} contexts={contextPreview.length ? contextPreview : discussion.draft.contexts} preview={preview} />
    </View>}
  </View>;
}
