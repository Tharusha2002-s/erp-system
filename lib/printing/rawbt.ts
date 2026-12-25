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
 * Largest job sent in one link. Android passes the link to RawBT inside an
 * Intent, and an Intent above about 1 MB fails; 700 000 base64 characters
 * (about 520 KB of raster, a receipt over 10 m long at 58 mm) stays well below.
 */
export const RAWBT_MAX_BASE64 = 700_000;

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
