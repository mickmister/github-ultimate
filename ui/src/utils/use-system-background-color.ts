import * as SystemUI from "expo-system-ui";
import { useEffect } from "react";
import { useCSSVariable } from "uniwind";

export function useSystemBackgroundColor() {
  const color = useCSSVariable("--app-background");

  useEffect(() => {
    // Cosmetic native integration may be unavailable on the current platform.
    void SystemUI.setBackgroundColorAsync(color as unknown as string).catch(() => {});
  }, [color]);
}
