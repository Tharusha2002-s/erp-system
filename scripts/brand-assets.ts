/**
 * Builds every app icon from ONE source, so the website and the Android app
 * always show the same logo:
 *
 *   npm run brand:icons                         # the app's own mark (white boxes on navy)
 *   npm run brand:icons -- --logo path/logo.png # the business logo (PNG, JPEG, WebP or SVG)
 *   npm run brand:icons -- --web-only           # only the website's icons (no Android files)
 *
 * Writes:
 *   app/favicon.ico, app/icon.png, app/apple-icon.png   (browser tab, bookmarks, phone home screen)
 *   public/icons/icon-192.png, icon-512.png             (installed web app, app/manifest.ts)
 *   mobile/assets/icon-only.png, icon-foreground.png, icon-background.png, splash.png
 * then generates every Android size with @capacitor/assets (launcher icons,
 * adaptive icons, splash screens). Rebuild the APK afterwards (npm run android:debug / android:release).
 *
 * Options: --background "#ffffff" (icon background; default white with a logo,
 * navy for the built-in mark). Renders with the installed browser (Playwright,
 * Edge by default; E2E_BROWSER_CHANNEL=chrome to change).
 * The logo printed on reports and invoices is set separately: Settings → Logo.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";

const NAVY = "#1f3864";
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

function args() {
  const argv = process.argv.slice(2);
  const value = (name: string) => {
    const i = argv.indexOf(name);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const logo = value("--logo");
  const background = value("--background");
  if (background && !/^#[0-9a-f]{6}$/i.test(background)) throw new Error(`--background must be a colour like #ffffff (got ${background}).`);
  return { logo, background, webOnly: argv.includes("--web-only") };
}

const MIME: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".svg": "image/svg+xml" };

function logoDataUrl(file: string): string {
  const full = path.resolve(file);
  if (!existsSync(full)) throw new Error(`Logo file not found: ${full}`);
  const mime = MIME[path.extname(full).toLowerCase()];
  if (!mime) throw new Error("The logo must be a .png, .jpg, .jpeg, .webp or .svg file.");
  return `data:${mime};base64,${readFileSync(full).toString("base64")}`;
}

/** The artwork at a given size: the business logo, or the white boxes mark. */
function art(logo: string | null, size: number): string {
  if (logo) return `<img src="${logo}" style="width:${size}px;height:${size}px;object-fit:contain">`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${PATHS.map((d) => `<path d="${d}"/>`).join("")}</svg>`;
}

const page = (size: number, body: string, background: string) =>
  `<!doctype html><html><body style="margin:0;width:${size}px;height:${size}px;background:${background};display:grid;place-items:center">${body}</body></html>`;

/** A rounded tile with the artwork, as used for the favicon and the splash. */
const tile = (size: number, artSize: number, logo: string | null, background: string) =>
  `<div style="width:${size}px;height:${size}px;border-radius:${Math.round(size * 0.22)}px;background:${background};display:grid;place-items:center;${logo ? "box-shadow:inset 0 0 0 1px #d4d4d8" : ""}">${art(logo, artSize)}</div>`;

/** ICO file holding PNG images (supported by every current browser). */
function ico(pngs: { size: number; data: Buffer }[]): Buffer {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(pngs.length, 4);
  let offset = 6 + 16 * pngs.length;
  const entries = pngs.map(({ size, data }) => {
    const e = Buffer.alloc(16);
    e.writeUInt8(size >= 256 ? 0 : size, 0);
    e.writeUInt8(size >= 256 ? 0 : size, 1);
    e.writeUInt8(0, 2);
    e.writeUInt8(0, 3);
    e.writeUInt16LE(1, 4);
    e.writeUInt16LE(32, 6);
    e.writeUInt32LE(data.length, 8);
    e.writeUInt32LE(offset, 12);
    offset += data.length;
    return e;
  });
  return Buffer.concat([header, ...entries, ...pngs.map((p) => p.data)]);
}

async function main() {
  const { logo: logoFile, background: bgArg, webOnly } = args();
  const logo = logoFile ? logoDataUrl(logoFile) : null;
  const bg = bgArg ?? (logo ? "#ffffff" : NAVY);

  const images: { file: string; size: number; html: string; transparent?: boolean; android?: true }[] = [
    // Legacy launcher icon: full square (launchers round / mask it).
    { file: "mobile/assets/icon-only.png", size: 1024, html: page(1024, art(logo, logo ? 720 : 560), bg), android: true },
    // Adaptive icon layers: the artwork stays inside the 66% safe zone.
    { file: "mobile/assets/icon-foreground.png", size: 1024, html: page(1024, art(logo, logo ? 560 : 440), "transparent"), transparent: true, android: true },
    { file: "mobile/assets/icon-background.png", size: 1024, html: page(1024, "", bg), android: true },
    // Splash: the logo tile centred on white (Android 12+ shows the icon on the background colour).
    { file: "mobile/assets/splash.png", size: 2732, html: page(2732, tile(520, logo ? 420 : 320, logo, bg), "#ffffff"), android: true },
    // Website: home-screen / bookmark icons.
    { file: "app/icon.png", size: 512, html: page(512, tile(512, logo ? 420 : 300, logo, bg), "transparent"), transparent: true },
    { file: "app/apple-icon.png", size: 180, html: page(180, art(logo, logo ? 140 : 104), bg) },
    // Installed web app (Chrome "Install app", app/manifest.ts): full squares with the artwork inside
    // the centre 80% (maskable safe zone), so Android can crop them to any launcher shape.
    ...([192, 512] as const).map((size) => ({ file: `public/icons/icon-${size}.png`, size, html: page(size, art(logo, Math.round(size * (logo ? 0.62 : 0.56))), bg) })),
  ];
  const faviconSizes = [16, 32, 48];

  const browser = await chromium.launch({ channel: process.env.E2E_BROWSER_CHANNEL ?? "msedge" });
  try {
    const shoot = async (size: number, html: string, transparent: boolean) => {
      const context = await browser.newContext({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
      const tab = await context.newPage();
      await tab.setContent(html);
      await tab.waitForFunction(() => Array.from(document.images).every((i) => i.complete));
      const png = await tab.screenshot({ omitBackground: transparent });
      await context.close();
      return png;
    };
    for (const image of images) {
      if (webOnly && image.android) continue;
      mkdirSync(path.dirname(image.file), { recursive: true });
      writeFileSync(image.file, await shoot(image.size, image.html, image.transparent ?? false));
      console.log(`✔ ${image.file} (${image.size}×${image.size})`);
    }
    const favicons = [];
    for (const size of faviconSizes) {
      const artSize = Math.round(size * (logo ? 0.86 : 0.66));
      favicons.push({ size, data: await shoot(size, page(size, tile(size, artSize, logo, bg), "transparent"), true) });
    }
    writeFileSync("app/favicon.ico", ico(favicons));
    console.log(`✔ app/favicon.ico (${faviconSizes.join(", ")} px)`);
  } finally {
    await browser.close();
  }
  if (webOnly) {
    console.log("\nDone (website icons only; the Android app's icons were left as they are).");
    return;
  }

  console.log("\nGenerating the Android sizes (@capacitor/assets)…");
  const result = spawnSync(
    "npx",
    ["--yes", "@capacitor/assets@4.0.0", "generate", "--android", "--assetPath", "mobile/assets", "--iconBackgroundColor", bg, "--splashBackgroundColor", "#ffffff"],
    { stdio: "inherit", shell: process.platform === "win32" }, // npx is a .cmd on Windows; every argument is a fixed string or a checked colour
  );
  if (result.status !== 0) {
    console.error("\n✖ @capacitor/assets failed (it needs the internet the first time). The source images are ready in mobile/assets; run it again later.");
    process.exit(1);
  }
  const colour = "android/app/src/main/res/values/ic_launcher_background.xml";
  writeFileSync(colour, readFileSync(colour, "utf8").replace(/<color name="ic_launcher_background">[^<]*<\/color>/, `<color name="ic_launcher_background">${bg}</color>`));
  console.log("\nDone. Rebuild the APK to see the new launcher icon: npm run android:debug (or android:release).");
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
