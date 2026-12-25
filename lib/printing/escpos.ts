/**
 * ESC/POS raster printing (pure, no browser APIs). Thermal printers rarely
 * have a Sinhala font, so the receipt is drawn as an image by the browser
 * (which shapes Sinhala correctly) and sent as black/white raster rows with
 * GS v 0, the command nearly every 58/80 mm ESC/POS printer supports.
 */

/** Printable width in dots at 203 dpi (8 dots/mm): 58 mm paper -> 48 mm, 80 mm paper -> 72 mm. */
export const PRINT_DOTS: Record<58 | 80, number> = { 58: 384, 80: 576 };

/** RGBA pixels -> 1 bit per pixel, MSB first, 1 = black. Transparent counts as white. */
export function toMonochrome(rgba: Uint8ClampedArray, width: number, height: number, threshold = 160): Uint8Array {
  if (width % 8 !== 0) throw new Error("Raster width must be a multiple of 8 dots.");
  const bytesPerRow = width / 8;
  const out = new Uint8Array(bytesPerRow * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const alpha = rgba[i + 3] / 255;
      // Composite over white, then Rec. 601 luma.
      const r = 255 - alpha * (255 - rgba[i]);
      const g = 255 - alpha * (255 - rgba[i + 1]);
      const b = 255 - alpha * (255 - rgba[i + 2]);
      const luma = 0.299 * r + 0.587 * g + 0.114 * b;
      if (luma < threshold) out[y * bytesPerRow + (x >> 3)] |= 0x80 >> (x & 7);
    }
  }
  return out;
}

/** Drops blank rows at the bottom (saves paper). */
export function trimBottom(bits: Uint8Array, bytesPerRow: number, height: number, keep = 8): number {
  for (let y = height - 1; y >= 0; y--) {
    for (let i = 0; i < bytesPerRow; i++) if (bits[y * bytesPerRow + i] !== 0) return Math.min(height, y + 1 + keep);
  }
  return 0;
}

/**
 * Full job: ESC @ (reset), the image in bands of `band` rows (GS v 0 m=0),
 * then feed `feedLines` lines so the receipt clears the tear bar. Bands of 64
 * rows (3 KB at 58 mm) keep each command within small portable-printer buffers.
 */
export function rasterJob(bits: Uint8Array, width: number, height: number, options: { band?: number; feedLines?: number } = {}): Uint8Array {
  const bytesPerRow = width / 8;
  const band = Math.max(1, Math.min(options.band ?? 64, 255));
  const parts: number[][] = [[0x1b, 0x40]];
  for (let top = 0; top < height; top += band) {
    const rows = Math.min(band, height - top);
    parts.push([0x1d, 0x76, 0x30, 0x00, bytesPerRow & 0xff, (bytesPerRow >> 8) & 0xff, rows & 0xff, (rows >> 8) & 0xff]);
    parts.push(Array.from(bits.subarray(top * bytesPerRow, (top + rows) * bytesPerRow)));
  }
  parts.push([0x1b, 0x64, Math.max(0, Math.min(options.feedLines ?? 4, 255))]);
  const length = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(length);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

/** Splits a job into write-sized chunks (Bluetooth LE writes are small). */
export function chunks(bytes: Uint8Array, size: number): Uint8Array[] {
  const out: Uint8Array[] = [];
  for (let i = 0; i < bytes.length; i += size) out.push(bytes.subarray(i, i + size));
  return out;
}
