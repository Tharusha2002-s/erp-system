import { Capacitor, registerPlugin } from "@capacitor/core";

/**
 * Running inside the Android app (Capacitor shell around the hosted site)?
 * In a normal browser every native helper falls back to the web behaviour.
 */
export function isNativeApp(): boolean {
  return typeof window !== "undefined" && Capacitor.isNativePlatform();
}

/** Android print framework (prints the current page; offers "Save as PDF"). Local plugin in the Android project. */
export type NativePrintPlugin = {
  print(options: { name: string; widthMm?: number; heightMm?: number; landscape?: boolean }): Promise<void>;
};
export const NativePrint = registerPlugin<NativePrintPlugin>("NativePrint");
