import { useMemo } from 'react';
import { Image, Pressable, ScrollView, Text, View } from 'react-native';
import { ChatProvider, Conversation, Message, MessageResponse, PromptInput, PromptInputBody, PromptInputSubmit, PromptInputTextarea, createStreamingStore, type ChatMessage } from '@/components/chat';
import { useConversations } from '@/chat/provider';
import type { ContextPixels } from './context-preview';
import type { ContextReference } from '@/chat/composite-draft';

/** Native transcript outside the DOM board. All actions remain session-addressed. */
export function DiscussionPanel({ sessionId, contexts, preview, hideContext }: { sessionId?: string; contexts: readonly ContextReference[]; preview?: ContextPixels; hideContext?: boolean }) {
  const controller = useConversations();
  const streamingStore = useMemo(() => createStreamingStore(), []);
  const entry = sessionId ? controller.entries.get(sessionId) : undefined;
  const value = { messages: entry?.messages || [], input: entry?.draft || '', setInput: (text: string) => { if (sessionId) controller.setSessionDraft(sessionId, text); }, isGenerating: !entry || !controller.canSend(entry), onSend: () => sessionId ? controller.sendSession(sessionId) : false, streamingStore };
  const renderMessage = ({ item }: { item: ChatMessage }) => <Message from={item.role}><MessageResponse>{item.content}</MessageResponse></Message>;

  return <View style={{ flex: 1, minHeight: 180, backgroundColor: '#161b26' }}>
    {!hideContext && <DiscussionContext contexts={contexts} preview={preview} sessionId={sessionId} />}
    <ChatProvider value={value}><Conversation backgroundColor="#161b26" renderMessage={renderMessage}><PromptInput><PromptInputBody><PromptInputTextarea /><PromptInputSubmit /></PromptInputBody></PromptInput></Conversation></ChatProvider>
  </View>;
}

export function DiscussionContext({ sessionId, contexts, preview }: { sessionId?: string; contexts: readonly ContextReference[]; preview?: ContextPixels }) {
  const controller = useConversations();
  const entry = sessionId ? controller.entries.get(sessionId) : undefined;

  return (
    <View accessibilityLabel="Exact discussion context preview" style={{ padding: 8, borderBottomWidth: 1, borderColor: '#42516b', backgroundColor: '#1b2333' }}>
      {/* Reserve the exact preview footprint while bytes are authorized/rendered.
          Async availability must never move the composer during a Send press. */}
      <View style={{ height: contexts.some(context => context.source) ? (contexts.some(context => context.source && context.region) ? 165 : 90) : 0, overflow: 'hidden' }}>
      {preview?.crop && <Image accessibilityLabel="Exact selected crop" source={{ uri: preview.crop }} resizeMode="contain" style={{ height: 110, width: '100%' }} />}
      {preview && <Image accessibilityLabel="Exact board-owned original" source={{ uri: preview.original }} resizeMode="contain" style={{ height: preview.crop ? 55 : 90, width: '100%' }} />}
      {!preview && contexts.some(context => context.source) && <Text style={{ color: '#b1bed3' }}>Exact image unavailable — no replacement pixels</Text>}
      </View>
      <ScrollView style={{ maxHeight: 64 }}>{contexts.map((context, index) => <Text key={index} style={{ color: '#edf2fc' }}>{index + 1}. {context.objectId} · {context.objectRevision}{context.region ? ` · crop ${context.region.x},${context.region.y} ${context.region.width}×${context.region.height}` : ' · original'}{context.source ? ` · ${context.source.imageId}/${context.source.revision}` : ''}</Text>)}</ScrollView>
      <Text style={{ color: '#b1bed3' }}>{entry?.chat.label || 'Choose a linked conversation or Send an explicit draft'} · viewing does not retarget the unsent draft</Text>
      {entry && <Pressable accessibilityRole="button" style={{ minHeight: 44, justifyContent: 'center' }} onPress={() => controller.stopSession(entry.chat.sessionId)}><Text style={{ color: '#a8c8ff' }}>Stop {entry.chat.label}</Text></Pressable>}
      {(entry?.error || entry?.snapshot?.error) && <Text accessibilityRole="alert" style={{ color: '#edf2fc' }}>{entry.error || entry.snapshot?.error}</Text>}
    </View>
  );
}
