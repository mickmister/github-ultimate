import { createContext, use, useRef, type ReactNode, type RefObject } from "react";
import { Keyboard, type TextInput } from "react-native";
import { submitAccepted } from "./submit-accepted";
import type { StreamingStore } from "./streaming-store";
import type { ChatMessage } from "./types";

export type ChatContextValue = {
  messages: ChatMessage[];
  input: string;
  setInput: (value: string) => void;
  isGenerating: boolean;
  // Accept and clear the draft synchronously; stream completion is separate.
  onSend: () => boolean;
  streamingStore: StreamingStore;
  error?: Error | null;
};

type ComposerContextValue = ChatContextValue & {
  composerRef: RefObject<TextInput | null>;
};

const ChatContext = createContext<ComposerContextValue | null>(null);

// Every composer entry point shares the acceptance-only focus recovery.
export function ChatProvider({ value, children }: { value: ChatContextValue; children: ReactNode }) {
  const composerRef = useRef<TextInput>(null);
  const onSend = () => submitAccepted(value.onSend, () => composerRef.current?.blur(), () => Keyboard.dismiss());

  return <ChatContext value={{ ...value, composerRef, onSend }}>{children}</ChatContext>;
}

export function useChatContext() {
  const ctx = use(ChatContext);

  if (!ctx) throw new Error("useChatContext must be used within <Chat>");

  return ctx;
}
