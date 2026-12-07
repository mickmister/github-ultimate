import { ChatProvider, Conversation, ConversationEmptyState, ConversationScrollButton, Message, MessageResponse, PromptInput, PromptInputBody, PromptInputSubmit, PromptInputTextarea, createStreamingStore, type ChatMessage } from '@/components/chat';
import { MainHeader } from '@/components/main-header';
import { useSession } from '@/pi/context';
import { useMemo } from 'react';
import { Button, Text, View, Keyboard } from 'react-native';
import { Link } from 'expo-router';
export default function ChatScreen() {
  const session = useSession();
  const { snapshot } = session;
  const streamingStore = useMemo(() => createStreamingStore(), []);
  const messages: ChatMessage[] = snapshot.messages.map((message, index) => ({
    id: `${index}-${message.timestamp}`, role: message.role === 'user' ? 'user' : 'assistant',
    content: (message.role === 'toolResult' ? `Tool result: ${message.toolName}${message.isError ? ' (error)' : ''}\n` : '') + (typeof message.content === 'string' ? message.content : message.content.map(block => {
      if (block.type === 'text') return block.text;
      if (block.type === 'thinking') return block.thinking ? `Thinking: ${block.thinking}` : '';
      if (block.type === 'toolCall') return `Tool: ${block.name}\n${JSON.stringify(block.arguments)}`;
      return '';
    }).filter(Boolean).join('\n\n')),
  }));
  const chat = { messages, input: session.input, setInput: session.setInput, isGenerating: snapshot.busy, streamingStore,
    onSend: () => { const accepted = session.send(); if (accepted) Keyboard.dismiss(); return accepted; } };
  return <><View className="px-4 py-2 bg-background gap-1">
    <Link href="/connections">Connections and models</Link>
    <Text className="text-foreground">{snapshot.saving ? 'Saving…' : snapshot.saveError ? 'Save failed' : snapshot.dirty ? 'Unsaved' : 'Saved'} · {snapshot.phase}</Text>
    {(session.error || snapshot.error || snapshot.saveError) && <Text accessibilityRole="alert" className="text-foreground">{session.error || snapshot.error || snapshot.saveError}</Text>}
    {snapshot.dirty && !snapshot.saving && <Button title="Retry save" onPress={() => void session.handle?.retrySave()} />}
    {snapshot.busy && <Button title="Stop" onPress={() => session.handle?.stop()} />}
    {!snapshot.busy && snapshot.phase === 'interrupted' && <Button title="Continue interrupted turn (no replay)" onPress={() => void session.handle?.send()} />}
  </View><ChatProvider value={chat}><Conversation renderMessage={({ item }) => <Message from={item.role}><MessageResponse>{item.content}</MessageResponse></Message>}
    emptyState={<ConversationEmptyState title="Pi chat" description="Choose connections to start a conversation" />}>
    <ConversationScrollButton /><PromptInput><PromptInputBody><PromptInputTextarea /><PromptInputSubmit /></PromptInputBody></PromptInput>
  </Conversation></ChatProvider><MainHeader /></>;
}
