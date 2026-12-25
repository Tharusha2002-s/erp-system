"use client";

import { useEffect } from "react";
import { applyTheme, subscribeTheme } from "@/lib/theme";

/**
 * Keeps the page's theme current after load: "System" follows the device
 * when it switches between light and dark, a choice made in another tab is
 * picked up, and the Android status bar matches. Renders nothing.
 */
export function ThemeSync() {
  useEffect(() => {
    applyTheme();
    return subscribeTheme(() => undefined);
  }, []);
  return null;
}
