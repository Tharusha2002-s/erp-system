import { defineConfig } from "@playwright/test";

/**
 * Android app tests (Stage 12): drive the REAL app (debug APK, Android
 * WebView) on an emulator or USB phone through adb. Run through the e2e
 * harness so the app talks to a production build on a disposable test schema:
 *
 *   npm run android:debug                                   (build the APK)
 *   npm run test:e2e -- --config playwright.android.config.ts
 *
 * Needs a running emulator (or phone with USB debugging) visible to `adb devices`.
 */
export default defineConfig({
  testDir: "tests/android",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  timeout: 240_000,
  expect: { timeout: 30_000 },
});
