import React, { createContext, use } from "react";
import { useConversations } from '../chat/provider';

export type Model = {
  id: string;
  label: string;
  subtitle?: string;
};

type ModelContextValue = {
  models: readonly Model[];
  selectedModel: string;
  extendedThinking: boolean;
  setExtendedThinking: (value: boolean) => void;
};

const ModelContext = createContext<ModelContextValue | null>(null);

export function ModelProvider({
  children,
  models: _models,
}: {
  children: React.ReactNode;
  models: readonly Model[];
}) {
  const controller = useConversations();
  const models = controller.connections.inference.map(connection => ({ id: connection.model, label: connection.model, subtitle: connection.name }));
  const selectedModel = controller.inference?.model || '';
  const extendedThinking = false;

  const setExtendedThinking = (_value: boolean) => {};

  return (
    <ModelContext
      value={{ models, selectedModel, extendedThinking, setExtendedThinking }}
    >
      {children}
    </ModelContext>
  );
}

export function useModel() {
  const context = use(ModelContext);

  if (!context) {
    throw new Error("useModel must be used within a ModelProvider");
  }

  return context;
}
