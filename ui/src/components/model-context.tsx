import { useSession } from '@/pi/context';
import React, { createContext, use, useState } from "react";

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
  const [extendedThinking, setExtendedThinking] = useState(false);
  const session = useSession();
  const models = session.inference.map(item => ({ id: item.id, label: item.model, subtitle: item.name }));
  const selectedModel = session.modelId;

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
