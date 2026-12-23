/**
 * Renders the Android icon / splash SOURCE images (mobile/assets/*.png) from
 * the app's own logo (the Boxes icon on the primary colour, as in the
 * sidebar), using the installed browser. Then generate every Android size:
 *
 *   npx tsx scripts/android-assets.ts
 *   npx @capacitor/assets@4.0.0 generate --android --assetPath mobile/assets \
 *     --iconBackgroundColor "#171717" --splashBackgroundColor "#ffffff"
 *
 * Placeholder branding: replace mobile/assets/*.png with the business logo
 * (same file names and sizes) and run the second command again.
 */
import path from "node:path";
import { chromium } from "@playwright/test";

const DARK = "#171717";
const PATHS = [
  "M2.97 12.92A2 2 0 0 0 2 14.63v3.24a2 2 0 0 0 .97 1.71l3 1.8a2 2 0 0 0 2.06 0L12 19v-5.5l-5-3z",
  "m7 16.5-4.74-2.85",
  "m7 16.5 5-3",
  "M7 16.5v5.17",
  "M12 13.5V19l3.97 2.38a2 2 0 0 0 2.06 0l3-1.8a2 2 0 0 0 .97-1.71v-3.24a2 2 0 0 0-.97-1.71L17 10.5z",
  "m17 16.5-5-3",
  "m17 16.5 4.74-2.85",
  "M17 16.5v5.17",
  "M7.97 4.42A2 2 0 0 0 7 6.13v4.37l5 3 5-3V6.13a2 2 0 0 0-.97-1.71l-3-1.8a2 2 0 0 0-2.06 0z",
  "M12 8 7.26 5.15",
  "m12 8 4.74-2.85",
  "M12 13.5V8",
];
const glyph = (size: number, color: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${PATHS.map((d) => `<path d="${d}"/>`).join("")}</svg>`;

const page = (size: number, body: string, background: string) =>
  `<!doctype html><html><body style="margin:0;width:${size}px;height:${size}px;background:${background};display:grid;place-items:center">${body}</body></html>`;

const IMAGES: { file: string; size: number; html: string; transparent?: boolean }[] = [
  // Legacy launcher icon: full square (launchers round / mask it).
  { file: "icon-only.png", size: 1024, html: page(1024, glyph(560, "#ffffff"), DARK) },
  // Adaptive icon layers: the glyph stays inside the 66% safe zone.
  { file: "icon-foreground.png", size: 1024, html: page(1024, glyph(440, "#ffffff"), "transparent"), transparent: true },
  { file: "icon-background.png", size: 1024, html: page(1024, "", DARK) },
  // Splash: the logo tile centred on white (Android 12+ shows the icon on the background colour).
  {
    file: "splash.png",
    size: 2732,
    html: page(2732, `<div style="width:520px;height:520px;border-radius:120px;background:${DARK};display:grid;place-items:center">${glyph(320, "#ffffff")}</div>`, "#ffffff"),
  },
];

async function main() {
  const browser = await chromium.launch({ channel: process.env.E2E_BROWSER_CHANNEL ?? "msedge" });
  try {
    for (const image of IMAGES) {
      const context = await browser.newContext({ viewport: { width: image.size, height: image.size }, deviceScaleFactor: 1 });
      const tab = await context.newPage();
      await tab.setContent(image.html);
      await tab.screenshot({ path: path.join("mobile", "assets", image.file), omitBackground: image.transparent ?? false });
      await context.close();
      console.log(`✔ mobile/assets/${image.file} (${image.size}×${image.size})`);
    }
    // Dark-mode splash: same image (the app itself is light).
  } finally {
    await browser.close();
  }
}

void main();
