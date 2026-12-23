import { isNativeApp } from "./platform";

/**
 * Files in the Android app: a WebView ignores <a download>, so files are
 * fetched (with the owner's session cookie), written to the app's private
 * cache and handed to Android's share sheet, from where the owner saves them
 * (Files, Drive), opens them (Excel, Sheets) or sends them (WhatsApp, email).
 * No storage permission is needed; the cache is private to the app.
 */

const blobToBase64 = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",", 2)[1] ?? "");
    reader.onerror = () => reject(reader.error ?? new Error("Couldn't read the file."));
    reader.readAsDataURL(blob);
  });

export function safeFileName(name: string): string {
  const cleaned = name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "-").replace(/^\.+/, "").trim();
  return cleaned.slice(0, 120) || "file";
}

/** Writes the file to the app cache and opens the share sheet (Android app only). */
export async function shareFile(blob: Blob, fileName: string, title: string): Promise<void> {
  const [{ Filesystem, Directory }, { Share }] = await Promise.all([import("@capacitor/filesystem"), import("@capacitor/share")]);
  // A fresh folder per export keeps the file's own clean name (no prefix) without clashes.
  const path = `exports/${Date.now()}/${safeFileName(fileName)}`;
  const written = await Filesystem.writeFile({ path, data: await blobToBase64(blob), directory: Directory.Cache, recursive: true });
  await Share.share({ title, dialogTitle: title, files: [written.uri] });
}

/** File name from a Content-Disposition header (attachment; filename="x.csv"). */
export function fileNameFrom(disposition: string | null, fallback: string): string {
  const match = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(disposition ?? "");
  return safeFileName(match ? decodeURIComponent(match[1]) : fallback);
}

/**
 * Downloads a same-site file. Browser: normal download. Android app: fetch,
 * then the share sheet. Returns false when the browser should handle it.
 */
export async function downloadInApp(url: string, title: string): Promise<boolean> {
  if (!isNativeApp()) return false;
  const response = await fetch(url, { credentials: "same-origin" });
  if (!response.ok) throw new Error((await response.text()) || `The file couldn't be created (HTTP ${response.status}).`);
  const blob = await response.blob();
  await shareFile(blob, fileNameFrom(response.headers.get("content-disposition"), "export"), title);
  return true;
}
