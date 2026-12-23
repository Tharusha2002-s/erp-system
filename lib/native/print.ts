import { NativePrint, isNativeApp } from "./platform";

/**
 * Prints the current page with its print styles. A browser opens its print
 * dialog; the Android app opens the Android print screen, which also offers
 * "Save as PDF" (window.print() does nothing inside an Android WebView).
 * widthMm / heightMm set the paper (e.g. an 80 mm receipt).
 */
export async function printDocument(options: { name: string; widthMm?: number; heightMm?: number; landscape?: boolean }): Promise<void> {
  if (isNativeApp()) {
    await NativePrint.print({ ...options, name: options.name.replace(/[\\/:*?"<>|]+/g, "-").slice(0, 80) || "Document" });
    return;
  }
  window.print();
}
