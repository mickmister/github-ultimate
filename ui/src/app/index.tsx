import { ChatProvider, Conversation, ConversationEmptyState, ConversationScrollButton, Message, MessageResponse, PromptInput, PromptInputBody, PromptInputSubmit, PromptInputTextarea, createStreamingStore, type ChatMessage } from '@/components/chat';
import { MainHeader } from '@/components/main-header';
import { useConversations } from '@/chat/provider';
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
  const [repository, setRepository] = useState(params.repository || '');
  const [workspace, setWorkspace] = useState(params.workspace || '');
  const [recoveryOpen, setRecoveryOpen] = useState(false);
  useEffect(() => {
    if (controller.storage && controller.workspace && (params.repository !== controller.workspace.repository || params.workspace !== controller.workspace.workspace)) router.setParams(controller.route().params);
  }, [controller, controller.workspace, controller.storage, params.repository, params.workspace, router]);
  const isGenerating = !!(entry?.pending || entry?.snapshot?.busy);
  const chat = { messages: entry?.messages || [], input: entry?.draft || '', setInput: (text: string) => controller.setDraft(text), isGenerating: isGenerating || !!entry?.stale || entry?.snapshot?.phase !== 'idle', onSend: () => controller.send(), streamingStore };
  const renderMessage = ({ item }: { item: ChatMessage }) => <Message from={item.role}><MessageResponse>{item.content}</MessageResponse><Pressable accessibilityRole="button" accessibilityLabel={`Reveal canonical content ${item.id}`} onPress={() => controller.reveal(item.id)}><Text className="text-muted-foreground">Reveal canonical content</Text></Pressable></Message>;
  return <>
    <View className="p-3 gap-2 border-b border-border bg-background">
      <Text className="text-foreground">{entry?.chat.label || 'Chat'}{controller.workspace ? ` · ${controller.workspace.repository} / ${controller.workspace.workspace}` : ''}</Text>
      <Text className="text-muted-foreground">{controller.status}</Text>
      <Text className="text-foreground">Model: {controller.inference?.model || 'Select an inference profile'}</Text>
      <Link href="/(settings)/connections" accessibilityRole="button" className="text-foreground">Manage connection profiles</Link>
      <Pressable accessibilityRole="button" onPress={() => { setSetup(!setup); setInferenceId(controller.inference?.id || ''); setStorageId(controller.storage?.id || ''); setRepository(controller.workspace?.repository || params.repository || ''); setWorkspace(controller.workspace?.workspace || params.workspace || ''); }}><Text className="text-foreground">{controller.runtime?.workspaceFreeChat ? 'Change connections' : 'Change connections / workspace'}</Text></Pressable>
      {(!controller.storage || setup) && <ScrollView style={{ maxHeight: 260 }}>
        <Text className="text-foreground">Inference connection (restore requires the saved model)</Text>
        {controller.connections.inference.map(c => <Pressable accessibilityRole="button" key={c.id} onPress={() => setInferenceId(c.id)}><Text className="text-foreground">{inferenceId === c.id ? '✓ ' : ''}{c.name} · {c.model}</Text></Pressable>)}
        <Text className="text-foreground">Writable storage connection</Text>
        {controller.connections.storage.filter(c => c.allowRead && c.allowUpload).map(c => <Pressable accessibilityRole="button" key={c.id} onPress={() => setStorageId(c.id)}><Text className="text-foreground">{storageId === c.id ? '✓ ' : ''}{c.name}</Text></Pressable>)}
        {!controller.runtime?.workspaceFreeChat && <><TextInput accessibilityLabel="Repository" placeholder="owner/repository" placeholderTextColorClassName="tint-muted-foreground" value={repository} onChangeText={setRepository} className="text-foreground bg-card border border-border p-2" />
        <TextInput accessibilityLabel="Workspace" placeholder="Authorized workspace name" placeholderTextColorClassName="tint-muted-foreground" value={workspace} onChangeText={setWorkspace} className="text-foreground bg-card border border-border p-2" />
        <Pressable accessibilityRole="button" onPress={() => { void controller.discoverWorkspaces(`?repository=${encodeURIComponent(repository)}&workspace=${encodeURIComponent(workspace)}`); }}><Text className="text-foreground">Discover authorized workspaces</Text></Pressable>
        {controller.workspaces.map(w => <Pressable accessibilityRole="button" key={`${w.repository}/${w.workspace}`} onPress={() => { setRepository(w.repository); setWorkspace(w.workspace); }}><Text className="text-foreground">{w.repository} / {w.workspace}</Text></Pressable>)}</>}
        <Pressable accessibilityRole="button" onPress={() => { const i = controller.connections.inference.find(c => c.id === inferenceId); const s = controller.connections.storage.find(c => c.id === storageId); if (i && s) { void controller.selectConnections(i, s, controller.runtime?.workspaceFreeChat ? undefined : { repository, workspace }); setSetup(false); } }}><Text className="text-foreground">Use selected connections</Text></Pressable>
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
