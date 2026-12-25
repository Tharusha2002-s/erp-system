/**
 * RawBT hand-off (pure, no browser APIs apart from btoa).
 *
 * RawBT is a free Android app that owns the Bluetooth connection to a thermal
 * printer. Any app can hand it a print job through the `rawbt:` link scheme:
 * `rawbt:base64,<job>` sends the decoded bytes straight to the printer, so the
 * same ESC/POS raster job used for direct Bluetooth works unchanged (Sinhala
 * included, because the receipt is an image). It works with Classic-Bluetooth
 * printers too, which the Bluetooth LE path cannot reach.
 */

export const RAWBT_PACKAGE = "ru.a402d.rawbtprinter";
export const RAWBT_PLAY_URL = `https://play.google.com/store/apps/details?id=${RAWBT_PACKAGE}`;

/** Base64 of the bytes, built in slices so a large job never overflows the argument limit. */
export function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

/** The link that makes RawBT print these ESC/POS bytes. */
export function rawbtUrl(job: Uint8Array): string {
  return `rawbt:base64,${toBase64(job)}`;
}
