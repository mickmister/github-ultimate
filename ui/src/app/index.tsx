import { ChatProvider, Conversation, ConversationEmptyState, ConversationScrollButton, Message, MessageResponse, PromptInput, PromptInputBody, PromptInputSubmit, PromptInputTextarea, createStreamingStore, type ChatMessage } from '@/components/chat';
import { MainHeader } from '@/components/main-header';
import { useConversations } from '@/chat/provider';
import { sameWorkspace } from '@/chat/controller';
import type { Workspace } from '@/chat/contracts';
import { WorkspacePicker } from '@/components/chat/workspace-picker';
import { Link, useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, Text, TextInput, View } from 'react-native';

export default function ChatScreen() {
  'use no memo';
  const controller = useConversations();
  const router = useRouter();
  const params = useLocalSearchParams<{ repository?: string; workspace?: string }>();
  const entry = controller.current();
  const streamingStore = useMemo(() => createStreamingStore(), []);
  const [setup, setSetup] = useState(false);
  const [inferenceId, setInferenceId] = useState('');
  const [storageId, setStorageId] = useState('');
  const [workspace, setWorkspace] = useState<Workspace | undefined>(() => params.repository && params.workspace ? { repository: params.repository, workspace: params.workspace } : undefined);
  const [workspaceQuery, setWorkspaceQuery] = useState('');
  const [workspaceDetails, setWorkspaceDetails] = useState(false);
  const [applying, setApplying] = useState(false);
  const [recoveryOpen, setRecoveryOpen] = useState(false);

  useEffect(() => {
    if (controller.storage && controller.workspace && (params.repository !== controller.workspace.repository || params.workspace !== controller.workspace.workspace)) router.setParams(controller.route().params);
  }, [controller, controller.workspace, controller.storage, params.repository, params.workspace, router]);
  useEffect(() => {
    if (controller.runtime && !controller.runtime.workspaceFreeChat && (!controller.storage || setup)) void controller.discoverWorkspaces();
  }, [controller, controller.runtime, controller.storage, setup]);
  const query = workspaceQuery.trim().toLowerCase();
  const workspaces = controller.workspaces.filter(w => `${w.workspace} ${w.repository}`.toLowerCase().includes(query));
  const inference = controller.connections.inference.find(c => c.id === inferenceId);
  const storage = controller.connections.storage.find(c => c.id === storageId && c.allowRead && c.allowUpload);
  const canApply = !!inference && !!storage && !applying && (!!controller.runtime?.workspaceFreeChat || !controller.workspaceLoading && controller.workspaces.some(w => sameWorkspace(w, workspace)));

  async function applyConnections() {
    if (!canApply || !inference || !storage) return;

    if (!controller.runtime?.workspaceFreeChat && (controller.workspaceLoading || !controller.workspaces.some(w => sameWorkspace(w, workspace)))) return;

    setApplying(true);

    try { if (await controller.selectConnections(inference, storage, controller.runtime?.workspaceFreeChat ? undefined : workspace)) setSetup(false); }
    finally { setApplying(false); }
  }

  const isGenerating = !!(entry?.pending || entry?.snapshot?.busy);
  const chat = { messages: entry?.messages || [], input: entry?.draft || '', setInput: (text: string) => controller.setDraft(text), isGenerating: isGenerating || !!entry?.stale || entry?.snapshot?.phase !== 'idle', onSend: () => controller.send(), streamingStore };
  const renderMessage = ({ item }: { item: ChatMessage }) => <Message from={item.role}><MessageResponse>{item.content}</MessageResponse><Pressable accessibilityRole="button" accessibilityLabel={`Reveal canonical content ${item.id}`} onPress={() => controller.reveal(item.id)}><Text className="text-muted-foreground">Reveal canonical content</Text></Pressable></Message>;

  return <>
    <View className="p-3 gap-2 border-b border-border bg-background">
      <Text className="text-foreground">{entry?.chat.label || 'Chat'}{controller.workspace ? ` · ${controller.workspace.repository} / ${controller.workspace.workspace}` : ''}</Text>
      <Text className="text-muted-foreground">{controller.status}</Text>
      <Text className="text-foreground">Model: {controller.inference?.model || 'Select an inference profile'}</Text>
      <Link href="/(settings)/connections" accessibilityRole="button" className="text-foreground">Manage connection profiles</Link>
      <Pressable accessibilityRole="button" onPress={() => { setSetup(!setup); setInferenceId(controller.inference?.id || ''); setStorageId(controller.storage?.id || ''); setWorkspace(controller.workspace || (params.repository && params.workspace ? { repository: params.repository, workspace: params.workspace } : undefined)); setWorkspaceQuery(''); }}><Text className="text-foreground">{controller.runtime?.workspaceFreeChat ? 'Change connections' : 'Change connections / workspace'}</Text></Pressable>
      {(!controller.storage || setup) && <ScrollView style={{ maxHeight: 360 }}>
        <Text className="text-foreground">Inference connection</Text>
        {controller.connections.inference.map(c => <Pressable accessibilityRole="button" key={c.id} onPress={() => setInferenceId(c.id)}><Text className="text-foreground">{inferenceId === c.id ? '✓ ' : ''}{c.name} · {c.model}</Text></Pressable>)}
        <Text className="text-foreground">Chat storage</Text>
        {controller.connections.storage.filter(c => c.allowRead && c.allowUpload).map(c => <Pressable accessibilityRole="button" key={c.id} onPress={() => setStorageId(c.id)}><Text className="text-foreground">{storageId === c.id ? '✓ ' : ''}{c.name}</Text></Pressable>)}
        {!controller.runtime?.workspaceFreeChat && <View className="gap-2 py-2">
          <View className="flex-row items-center justify-between gap-2"><Text className="text-foreground">Workspaces</Text>
            <Pressable accessibilityRole="button" disabled={!controller.runtime || controller.workspaceLoading} accessibilityState={{ disabled: !controller.runtime || controller.workspaceLoading }} onPress={() => { void controller.discoverWorkspaces(); }}><Text className="text-foreground">Refresh workspaces</Text></Pressable>
          </View>
          <TextInput accessibilityLabel="Filter workspaces" placeholder="Filter workspaces" placeholderTextColorClassName="tint-muted-foreground" value={workspaceQuery} onChangeText={setWorkspaceQuery} className="text-foreground bg-card border border-border p-2" />
          {controller.workspaceLoading && <Text accessibilityLiveRegion="polite" className="text-muted-foreground">Loading workspaces…</Text>}
          {controller.workspaceError && <Text accessibilityRole="alert" className="text-foreground">{controller.workspaceError}</Text>}
          {!controller.workspaceLoading && !controller.workspaceError && !controller.workspaces.length && <Text className="text-muted-foreground">No workspace documents found in your authorized repositories.</Text>}
          {!controller.workspaceLoading && !!controller.workspaces.length && !workspaces.length && <Text className="text-muted-foreground">No matching workspaces.</Text>}
          {!!workspaces.length && <WorkspacePicker workspaces={workspaces} selected={workspace} onSelect={setWorkspace} />}
          {workspace && <Text className="text-muted-foreground">Selected workspace: {workspace.workspace}</Text>}
          {!!controller.workspaceNotices.length && <><Pressable accessibilityRole="button" onPress={() => setWorkspaceDetails(!workspaceDetails)}><Text className="text-foreground">Discovery details ({controller.workspaceNotices.length})</Text></Pressable>
            {workspaceDetails && controller.workspaceNotices.map(notice => <Text key={notice} className="text-muted-foreground">{notice}</Text>)}</>}
        </View>}
        <Pressable accessibilityRole="button" disabled={!canApply} accessibilityState={{ disabled: !canApply }} onPress={() => { void applyConnections(); }} className={`min-h-11 justify-center rounded-md border border-border p-2 ${canApply ? 'bg-accent' : 'bg-muted'}`}><Text className="text-foreground">{applying ? 'Connecting…' : 'Use selected connections'}</Text></Pressable>
      </ScrollView>}
      {controller.storage && !entry && <Pressable accessibilityRole="button" accessibilityLabel="Start new chat" onPress={() => controller.create()}><Text className="text-foreground">Start new chat</Text></Pressable>}
      {entry && <Text className="text-muted-foreground">{entry.stale ? 'Cached preview · sending disabled until validated' : 'Canonical recent display window'} · {entry.restoring ? 'Restoring…' : isGenerating ? entry.snapshot?.working ? 'Working…' : 'Pending…' : entry.snapshot?.phase === 'interrupted' ? 'Interrupted — Continue explicitly' : entry.snapshot?.saving ? 'Saving…' : entry.snapshot?.dirty ? 'Idle · Unsaved changes' : 'Idle'}</Text>}
      {[controller.error, controller.cacheError, entry?.error, entry?.draftNotice, entry?.snapshot?.error, entry?.snapshot?.saveError].filter(Boolean).map((error, i) => <Text key={i} accessibilityRole="alert" className="text-foreground">{error}</Text>)}
      {entry && <View className="flex-row flex-wrap gap-4">
        <Pressable accessibilityRole="button" onPress={() => { void controller.retryRestore(); }}><Text className="text-foreground">Revalidate / restore</Text></Pressable>
        {!entry.stale && entry.snapshot?.dirty && <Pressable accessibilityRole="button" onPress={() => { void controller.retrySave(); }}><Text className="text-foreground">Retry save</Text></Pressable>}
        {!entry.stale && !isGenerating && entry.snapshot?.phase === 'interrupted' && <Pressable accessibilityRole="button" onPress={() => controller.continue()}><Text className="text-foreground">Continue</Text></Pressable>}
        {isGenerating && <Pressable accessibilityRole="button" onPress={() => controller.stop()}><Text className="text-foreground">Stop</Text></Pressable>}
        {!!entry.snapshot && entry.count < entry.snapshot.messages.length && <Pressable accessibilityRole="button" onPress={() => controller.loadOlderMessages()}><Text className="text-foreground">Load older messages</Text></Pressable>}
      </View>}
      {entry?.recovery && <><Pressable accessibilityRole="button" onPress={() => setRecoveryOpen(!recoveryOpen)}><Text className="text-foreground">Unconfirmed local recovery preview (not model context)</Text></Pressable>{recoveryOpen && <ScrollView style={{ maxHeight: 180 }}><Text className="text-foreground">{entry.recovery.reason} · phase {entry.recovery.phase} · checkpoint {entry.recovery.reference || 'none'}{entry.recovery.submission ? `\nSubmission preview: ${entry.recovery.submission}` : ''}</Text>{entry.recovery.messages.map(m => <Text selectable key={m.id} className="text-foreground">{m.content}</Text>)}</ScrollView>}</>}
    </View>
    <ChatProvider value={chat}><Conversation renderMessage={renderMessage} emptyState={<ConversationEmptyState title="Chat" description={controller.runtime?.workspaceFreeChat ? 'Select inference and storage profiles; open or create a chat. No simulated responses.' : 'Select connections and an authorized workspace; open or create a chat. No simulated responses.'} />}><ConversationScrollButton /><PromptInput><PromptInputBody><PromptInputTextarea /><PromptInputSubmit /></PromptInputBody></PromptInput></Conversation></ChatProvider>
    <MainHeader />
  </>;
}
