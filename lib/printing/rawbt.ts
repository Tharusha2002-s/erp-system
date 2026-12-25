/**
 * Hand-off to the RawBT Android app (package ru.a402d.rawbtprinter), which
 * owns the Bluetooth connection to the printer.
 *
 * Only the route shown in RawBT's own demo app is used
 * (github.com/402d/DemoRawBtPrinter, MainActivity "test2"): an ACTION_VIEW
 * intent for the URI `rawbt:base64,<base64 of raw ESC/POS bytes>` sent to the
 * RawBT package. RawBT passes the bytes to the printer unchanged, so the job
 * must initialise the printer itself (ESC @); ours is an ESC/POS raster image
 * (GS v 0), which is why Sinhala prints exactly as drawn.
 *
 *  - Chrome / Android browsers: an `intent:` link (Chrome's documented
 *    Android intent syntax) naming the package, with a fallback page for when
 *    RawBT isn't installed.
 *  - The Android app (Capacitor WebView): the plain `rawbt:` URI; the app
 *    opens non-web links with ACTION_VIEW.
 *
 * RawBT does not report back to the web page: a hand-off is never a
 * confirmed print. The page says so and lets the owner check the paper.
 */

export const RAWBT_PACKAGE = "ru.a402d.rawbtprinter";
export const RAWBT_PLAY_STORE = `https://play.google.com/store/apps/details?id=${RAWBT_PACKAGE}`;

/**
 * Largest job sent inside the link itself. Android hands the link to RawBT
 * inside an Intent, which crosses processes through Binder: the whole
 * transaction must stay well under 1 MB, and the link's characters count
 * twice (UTF-16). The previous 700 000-character limit (1.4 MB) could make
 * Android drop a long receipt without opening RawBT at all.
 *
 * 150 000 characters (300 KB in the Intent, 112 KB of raster: about 2 300
 * dot rows = 29 cm of 58 mm receipt) is the safe ceiling; a longer receipt is
 * handed to RawBT as a picture through Android's share sheet instead (RawBT's
 * own image printing, the route of its demo's ACTION_SEND image/png), which
 * passes a file, not the data, so it has no size problem.
 */
export const RAWBT_DIRECT_MAX_BASE64 = 150_000;

/** How the job reaches RawBT: inside the link (one tap) or as a picture file (share sheet). */
export type RawbtRoute = "direct" | "picture";

export function rawbtRoute(base64Length: number): RawbtRoute {
  return base64Length <= RAWBT_DIRECT_MAX_BASE64 ? "direct" : "picture";
}

/**
 * Lines fed after the receipt (ESC d n, ~4 mm each) so the footer clears the
 * tear bar of a portable printer before the owner tears it off.
 */
export const RAWBT_FEED_LINES = 6;

/** Standard base64 (with + / and = padding), as RawBT's demo sends it. */
export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) binary += String.fromCharCode(...bytes.subarray(i, i + step));
  return btoa(binary);
}

/** `rawbt:base64,...` (Android app WebView). */
export function rawbtUri(base64: string): string {
  return `rawbt:base64,${base64}`;
}

/**
 * Chrome intent link: opens RawBT with `rawbt:base64,...`; if RawBT isn't
 * installed Chrome goes to `fallbackUrl` instead (an https address).
 */
export function rawbtIntentUrl(base64: string, fallbackUrl: string): string {
  return `intent:base64,${base64}#Intent;scheme=rawbt;package=${RAWBT_PACKAGE};S.browser_fallback_url=${encodeURIComponent(fallbackUrl)};end;`;
}

/** Android phone or tablet (browser or app)? RawBT only exists on Android. */
export function isAndroid(userAgent: string): boolean {
  return /Android/i.test(userAgent);
}
