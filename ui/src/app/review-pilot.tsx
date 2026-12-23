import { lazy, Suspense, useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { useUniwind } from 'uniwind';
import { PILOT_KEY, MAX_DRAFT_BYTES } from '@/review-pilot/model';
import { useConversations } from '@/chat/provider';
import { DiscussionState } from '@/chat/discussion-state';
import type { BoardImage, DiscussionBoard } from '@/chat/contracts';
import type { BoardMember, BoardSelection, PixelRequest } from '@/review-pilot/discussion-boundary';

const ReviewBoard = lazy(() => import('@/review-pilot/board-dom'));
export default function ReviewPilotScreen() {
  const { theme } = useUniwind();
  const controller = useConversations();
  const [discussion] = useState(() => new DiscussionState(controller, { kind: 'new', creationId: `board-${Date.now()}` }));
  useSyncExternalStore(discussion.subscribe, discussion.getVersion, discussion.getVersion);
  const [boardId] = useState(() => crypto.randomUUID());
  const board = useRef<DiscussionBoard | undefined>(undefined);
  const members = useRef<BoardMember[]>([]);
  const [pixelRequests, setPixelRequests] = useState<PixelRequest[]>([]);
  const pixelJobs = useRef(new Map<string, { resolve(image: BoardImage): void; reject(error: Error): void; timer: ReturnType<typeof setTimeout> }>());
  const [error, setError] = useState('');
  const scope = controller.scope;
  const storage = controller.storage;
  useEffect(() => {
    if (!storage || !scope || !controller.runtime?.discussionBoard) return;
    const jobs = pixelJobs.current;
    const current = controller.runtime.discussionBoard(storage, scope, boardId, (image, region) => new Promise((resolve, reject) => {
      if (image.mimeType !== 'image/png') { reject(Error('Cropping supports PNG only')); return; }
      const id = crypto.randomUUID();
      const timer = setTimeout(() => { jobs.delete(id); setPixelRequests(queue => queue.filter(request => request.id !== id)); reject(Error('Board pixel boundary timed out')); }, 15000);
      jobs.set(id, { resolve, reject, timer }); setPixelRequests(queue => [...queue, { id, base64: image.base64, region }]);
    }));
    board.current = current;
    void current.update(members.current).catch(failure => setError(String(failure)));
    return () => {
      current.close(); board.current = undefined;
      for (const job of jobs.values()) { clearTimeout(job.timer); job.reject(Error('Board authority closed')); }
      jobs.clear(); setPixelRequests([]);
    };
  }, [boardId, controller, scope, storage]);
  const onPixels = useCallback(async (id: string, base64: string, failure: string) => {
    const job = pixelJobs.current.get(id); if (!job) return;
    clearTimeout(job.timer); pixelJobs.current.delete(id);
    if (failure) job.reject(Error(failure)); else job.resolve({ base64, mimeType: 'image/png' });
    setPixelRequests(queue => queue.filter(request => request.id !== id));
  }, []);
  const onMembers = useCallback(async (values: BoardMember[]) => { members.current = values; await board.current?.update(values); }, []);
  const onAddContext = useCallback(async (selection: BoardSelection) => {
    const current = board.current;
    if (!current || !scope) throw Error('Choose inference, chat storage and workspace in Conversations first.');
    if (!members.current.some(member => member.objectId === selection.objectId && member.objectRevision === selection.objectRevision)) throw Error('Selection changed');
    const context = selection.image ? await current.add(selection.objectId, selection.objectRevision, selection.image) : { boardId, objectId: selection.objectId, objectRevision: selection.objectRevision };
    if (current !== board.current || scope !== controller.scope) throw Error('Discussion scope changed');
    discussion.add(selection.region ? { ...context, region: { ...selection.region, id: crypto.randomUUID(), revision: '1' } } : context);
  }, [boardId, controller, discussion, scope]);
  const loadDraft = useCallback(async () => AsyncStorage.getItem(PILOT_KEY), []);
  const saveDraft = useCallback(async (raw: string) => {
    if (raw.length > MAX_DRAFT_BYTES) throw Error('Pilot draft is too large.');
    await AsyncStorage.setItem(PILOT_KEY, raw);
  }, []);
  return <View style={{ flex: 1, minHeight: 0 }}>
    <Suspense fallback={<Text accessibilityRole="alert" style={{ padding: 20 }}>Loading review board…</Text>}>
      <ReviewBoard loadDraft={loadDraft} saveDraft={saveDraft} dark={theme === 'dark'} onMembers={onMembers} onAddContext={onAddContext} pixelRequest={pixelRequests[0]} onPixels={onPixels} dom={{ scrollEnabled: false, style: { flex: 1 } }} />
    </Suspense>
    <View style={{ padding: 10, gap: 6, maxHeight: 280, backgroundColor: theme === 'dark' ? '#161b26' : '#fff' }} accessibilityLabel="Discussion composer">
      <Text>Discussion · {discussion.draft.contexts.length} ordered contexts · unsent until Send</Text>
      <ScrollView horizontal style={{ maxHeight: 40 }}><Pressable accessibilityRole="button" onPress={() => discussion.edit({ destination: { kind: 'new', creationId: `board-${Date.now()}` } })}><Text>New conversation{discussion.draft.destination.kind === 'new' ? ' ✓' : ''}   </Text></Pressable>{[...new Map([...controller.catalog, ...[...controller.entries.values()].map(entry => entry.chat)].map(chat => [chat.sessionId, chat])).values()].map(chat => <Pressable key={chat.sessionId} accessibilityRole="button" accessibilityLabel={`Destination: ${chat.label}`} onPress={() => { discussion.edit({ destination: { kind: 'existing', scope, sessionId: chat.sessionId } }); void controller.open(chat, false); }}><Text>{chat.label}{discussion.draft.destination.kind === 'existing' && discussion.draft.destination.sessionId === chat.sessionId ? ' ✓' : ''}   </Text></Pressable>)}</ScrollView>
      <ScrollView horizontal style={{ maxHeight: 35 }}>{discussion.draft.contexts.map((context, index) => <Pressable key={`${index}:${context.objectId}`} accessibilityRole="button" accessibilityLabel={`Remove context ${index + 1}`} onPress={() => discussion.edit({ contexts: discussion.draft.contexts.filter((_, i) => i !== index) })}><Text>{index + 1}. {context.objectId}{context.region ? ' (crop + original)' : ''} ×   </Text></Pressable>)}</ScrollView>
      <TextInput accessibilityLabel="Discussion comment" placeholder="Comment on the selected context" multiline value={discussion.draft.text} onChangeText={text => discussion.edit({ text })} style={{ borderWidth: 1, borderColor: '#718096', padding: 8, minHeight: 42, maxHeight: 80 }} />
      <View style={{ flexDirection: 'row', gap: 16 }}><Pressable accessibilityRole="button" disabled={discussion.pending || !scope} onPress={() => { void discussion.send().catch(failure => setError(String(failure))); }}><Text>{discussion.pending ? 'Sending discussion…' : 'Send discussion'}</Text></Pressable><Pressable accessibilityRole="button" onPress={() => discussion.edit({ contexts: [] })}><Text>Clear contexts</Text></Pressable></View>
      {discussion.failed && <Pressable accessibilityRole="button" onPress={() => { const failed = discussion.failed; if (failed) discussion.edit({ text: failed.text, contexts: failed.contexts, destination: failed.destination }); }}><Text>Restore captured failed draft (replaces current edits explicitly)</Text></Pressable>}
      {(discussion.error || error) && <Text accessibilityRole="alert">{discussion.error || error}</Text>}
      <ScrollView horizontal style={{ maxHeight: 45 }}>{[...controller.entries.values()].map(entry => <View key={entry.chat.sessionId} style={{ marginRight: 16 }}><Text>{entry.chat.label}: {entry.snapshot?.busy ? 'Working' : entry.snapshot?.error || entry.error || entry.snapshot?.phase || 'Ready'}</Text><Pressable accessibilityRole="button" onPress={() => controller.stopSession(entry.chat.sessionId)}><Text>Stop {entry.chat.label}</Text></Pressable></View>)}</ScrollView>
    </View>
  </View>;
}
