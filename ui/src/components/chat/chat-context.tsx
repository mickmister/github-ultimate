import { createContext, use, useRef } from "react";
import { Keyboard, type TextInput } from "react-native";
import { submitAccepted } from "./submit-accepted";
import type { StreamingStore } from "./streaming-store";
import type { ChatMessage } from "./types";

export type ChatContextValue = {
  messages: ChatMessage[];
  input: string;
  setInput: (value: string) => void;
  isGenerating: boolean;
  onSend: () => boolean;
  composerRef?: React.RefObject<TextInput | null>;
  streamingStore: StreamingStore;
  error?: Error | null;
};

const ChatContext = createContext<ChatContextValue | null>(null);

// All submission adapters share acceptance and focus behavior. Rejection must not
// dismiss the keyboard or erase a draft. Acceptance is synchronous, not stream end.
export function ChatProvider({ value, children }: { value: ChatContextValue; children: React.ReactNode }) {
  const composerRef = useRef<TextInput>(null);
  const onSend = () => submitAccepted(value.onSend, () => composerRef.current?.blur(), () => Keyboard.dismiss());
  return <ChatContext value={{ ...value, composerRef, onSend }}>{children}</ChatContext>;
}

export function useChatContext() {
  const ctx = use(ChatContext);
  if (!ctx) throw new Error("useChatContext must be used within <Chat>");
  return ctx;
}
