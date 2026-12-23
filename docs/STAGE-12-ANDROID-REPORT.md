# Stage 12 report: Android app (Capacitor)

**Date:** 2026-12-24 · **Branch:** `feature/android`

## 1. Architecture

The Android app is a **Capacitor shell that loads the hosted Next.js site** over HTTPS (remote-hosted wrapper), exactly as the SRS describes ("the APK is a client wrapper; backend processing and database access remain on the hosted server").

```
 Android phone                                     Server (hosting, HTTPS)
 ┌──────────────────────────────┐                  ┌───────────────────────────────┐
 │ APK: Capacitor 9 shell        │   HTTPS pages,   │ Next.js app (pages, Server    │
 │  - WebView → server.url      │ ◄──────────────► │ Actions, /api/export)         │
 │  - local "can't connect" page │  session cookie  │  Prisma → Neon PostgreSQL     │
 │  - native: print, share,      │                  │  Cloudinary (server-side keys)│
 │    Bluetooth LE, back button  │                  └───────────────────────────────┘
 │  NO database, NO secrets      │
 └──────────────────────────────┘
```

- Nothing secret is in the APK: no `DATABASE_URL`, `DIRECT_URL`, Cloudinary key or secret (checked: every file of the release APK scanned for every `.env.local` value, 0 hits).
- The same web app serves browsers and the APK; in a browser all native helpers fall back to the normal web behaviour, so the website is unchanged.
- **Production address:** not set yet. The site has not been deployed (deployment is a later stage). The release APK is built with `CAP_SERVER_URL=https://<production address>`; until then only debug builds (local test server) are installable.

## 2. Configuration

| Item | Value |
|---|---|
| Application ID / package | `lk.retaildistribution.inventory` (permanent once published on Google Play; can still be changed before the first Play upload) |
| App name | Retail Distribution |
| Version | versionName **1.0.0**, versionCode **1** (`android/app/build.gradle`; bump both for each release) |
| Capacitor | `@capacitor/core` / `cli` / `android` **9.1.1**; `@capacitor/app` 9.0.2, `splash-screen` 9.0.2, `share` 9.0.2, `filesystem` 9.0.0; `@capacitor-community/bluetooth-le` 8.4.0 |
| Android | minSdk **26** (Android 8.0), compile / target SDK **37** (Android 17) |
| Build tools | Gradle 9.8.2 (wrapper), Android Gradle Plugin 9.4.1, Java 21 (Android Studio's bundled JDK; your `JAVA_HOME` JDK 17 is left as is) |
| Config files | `capacitor.config.ts`, `scripts/android.ts`, `android/` (committed), `mobile/src/` (local pages), `mobile/assets/` (icon sources) |

## 3. Android project changes

| File | Change |
|---|---|
| `AndroidManifest.xml` | camera-intent `<queries>` (Android 11+ visibility, not a permission); `allowBackup=false` + data-extraction rules (session cookie never backed up / transferred); network security config; `adjustResize`; Bluetooth scan "never for location"; location only up to Android 11 |
| `res/xml/network_security_config.xml` | Release: HTTPS only, system CAs |
| `src/debug/res/xml/network_security_config.xml` | Debug only: plain HTTP to `localhost` (test server via `adb reverse`) |
| `res/xml/file_paths.xml` | File sharing limited to camera photos (`Pictures/`) and exports cache (`exports/`) (template allowed the whole external storage) |
| `NativePrintPlugin.java` | Android print framework for the current page (printers or Save as PDF; receipt paper size; A4) |
| `MainActivity.java` | Registers the print plugin; flushes cookies when the app leaves the screen (login survives) |
| `build.gradle` | Version 1.0.0; release signing from a properties file outside the repo; release not debuggable, R8-minified |
| `values/styles.xml`, icons | White splash with the app icon; adaptive icon (Boxes logo on #171717) generated from `mobile/assets` |

## 4. Web app changes (no change in a browser)

| Area | Change |
|---|---|
| `components/native/native-app.tsx` | Hides the splash when the site has rendered; Android back button (dialogs, unsaved-form warning, history, double-press to leave) |
| Safe areas | Header extends under the status bar; menu, login, toasts and page sides pad with `env(safe-area-inset-*)` |
| Printing | `lib/native/print.ts`: all Print / PDF buttons (invoice, GRN, purchase, reports, receipt) use the Android print screen in the app |
| Exports | `components/list/download-link.tsx` + `lib/native/files.ts`: CSV / Excel open the share sheet in the app (save to Files / Drive, open in Excel, send) |
| Receipt | Bluetooth printing through native BLE in the app; "Share image" through the share sheet; system print at the roll size |
| Product photo | "Take photo" button on touch screens (camera app, no permission); "Choose image" as before |

## 5. Permissions

| Permission | Why | When asked |
|---|---|---|
| INTERNET | Load the hosted site | Never (normal permission) |
| BLUETOOTH_SCAN (never for location), BLUETOOTH_CONNECT | Find and use the receipt printer | First Bluetooth print (Android 12+) |
| ACCESS_FINE/COARSE_LOCATION (max Android 11), BLUETOOTH, BLUETOOTH_ADMIN (max Android 11) | Android 8–11 require location for any Bluetooth LE scan | First Bluetooth print on Android 8–11 only |

No camera, storage, contacts, phone or notification permission.

## 6. Authentication in the app

| Check | Result |
|---|---|
| Login, wrong password message | Verified (device test) |
| Cookie | Existing `__Host-erp_session`: Secure, HttpOnly, SameSite=Lax, path /; host-only (no domain). Unchanged; nothing in local storage |
| Session persists after leaving the app and Android killing it | Verified (home, force-stop, relaunch → still on the dashboard) |
| Logout | Verified; protected pages then redirect to login |
| Session expiry | Server-side (7 days, as on the web); the app shows the login page when the server says so |
| Backups | Disabled, so the cookie can't move to another phone |

## 7. Tests

| Check | Result |
|---|---|
| `npx tsc --noEmit`, `npx eslint .` | Clean (generated Android files excluded from lint) |
| `npm run test:unit` | **Pass: 128/128** (4 new: release address must be public HTTPS, debug HTTP only for localhost, Bluetooth write size from MTU, safe share-file names) |
| Web e2e (`npm run test:e2e`) | **153/154 in the full run**; the one failure was a dropped Neon database connection during a login ("Connection terminated unexpectedly"), not this stage's code; that spec group passes on rerun (**59/59**). See remaining issues |
| Production build (`next build`) | Pass |
| Debug APK (`npm run android:debug`) | **BUILD SUCCESSFUL**, `app-debug.apk` |
| Release APK (pipeline check) | **BUILD SUCCESSFUL** (R8), signed with the release key, `apksigner verify`: v2 signature verifies; manifest: not debuggable, backups off, target 37, the permissions above only; network config: HTTPS only; all 450 files scanned for secrets: **0**. Built against a placeholder address, then deleted |
| `npm audit` | 0 vulnerabilities (`tar` overridden to 8.1.7 for the Capacitor CLI; the icon generator is run with `npx`, not installed) |
| Live database | Untouched (0 business rows, no leftover test schema, 0 test images) |

**Device test** (`tests/android/android.spec.ts`, the real debug APK on the **Pixel 8 emulator, Android 17 / API 37, WebView 153**, against the production build on a disposable test schema): **passed**, 10 steps in 2.6 min:

| Step | Verified |
|---|---|
| Install and launch | versionName 1.0.0, minSdk 26; launches to the login page; native bridge active; app user-agent; header under the status bar with safe-area padding |
| Authentication | Wrong password message; login; **press Home, force-stop, relaunch: still signed in**; logout; protected pages redirect to login afterwards |
| Products | Search in English and **Sinhala**; photo upload from the phone → Cloudinary (test folder) → URL and public id saved; **"Take photo" opens the system camera app**; the app holds **no CAMERA permission** |
| Purchase → GRN | Purchase placed in the app; GRN: 50 delivered, 2 damaged → **48 in stock** |
| Delivery → invoice | Shop and product search, **manual batch choice**, quantities and prices; invoice total 3,000 and COGS 2,000 from the batch price; customer invoice shows Sinhala and **no buying price, COGS, profit or batch**; **Android print screen** opens with the invoice preview (A4, Sinhala) |
| Money | Partial shop payment, discount adjustment (balance 1,500), supplier payment, expense; the discount is not cash (3 cashbook entries) |
| Reports | KPI equals the sale; report lists the line; **CSV export → Android share sheet**, file in the app's private cache with its clean name, Sinhala inside |
| Back button | Back to the previous page; an open menu closes first; a form with typed input asks (native dialog), Cancel keeps the input; on the dashboard the first press only warns and the app stays open |
| No connection | Server unreachable → the app's error screen ("Can't open this page", Try again, Go to dashboard, nothing saved on the phone); connection back → **Try again** returns to the app |
| Integrity | All 19 integrity rules hold for everything the app created |

Screenshots of these screens were taken during the run (login, dashboard, GRN, delivery form with the keyboard open, invoice, Android print preview, report, share sheet, camera, no-connection screen).

**Problems found and fixed by the device test:** the error page couldn't read its server address (Capacitor serves only the error page locally; the address is now built into it); "Take photo" opened the photo picker instead of the camera on Android 11+ (added the camera-intent `<queries>` declaration); `usePathname()` in the root layout blocked prerendering (wrapped in Suspense); exported file names had a timestamp prefix (now a clean name in its own folder).

**Not tested:** a physical phone (none connected), a real Bluetooth / thermal printer (no Bluetooth on the emulator), Android 8–11 devices (the emulator runs Android 17), a slow mobile network (only "no connection" was simulated).

## 8. Known limitations

- **No production address yet**: release APKs must be built after deployment (`CAP_SERVER_URL=https://…`). A release build was made once against a placeholder address only to prove signing, R8, HTTPS-only config and the secret scan, then deleted.
- **Internet required**: the app shows a clear "can't connect" screen with retry; there is no offline mode (no sync system), and nothing is ever stored as if saved.
- **Bluetooth printing in the app is not tested on a real printer** (the emulator has no Bluetooth). The browser path was tested against a simulated printer in Stage 9; the app path reuses the same encoder with the native plugin and MTU-sized writes. Classic-Bluetooth-only printers still need "Share image" or a print service.
- **Tested on an emulator only** (Pixel 8, Android 17, WebView 153). No physical phone was connected; test on the owner's phone before rollout (section 10).
- **Thermal receipt via the Android print screen** depends on a print service for the printer (most portable printers provide an app / service); Bluetooth (direct) or Share image work without one.
- **Placeholder branding**: icon and splash use the app's existing logo (Boxes on dark); replace `mobile/assets/*.png` with the business logo and regenerate (section 10).
- Debug APKs contain `http://localhost:3100` (test server) and are for testing only.

## 9. APK and signing

| | |
|---|---|
| Debug APK | `android/app/build/outputs/apk/debug/app-debug.apk` (loads the local test server; for testing only) |
| Release APK | `android/app/build/outputs/apk/release/app-release.apk` (after `npm run android:release` with the production address) |
| Signing key | `C:\Users\<you>\.retail-distribution-android\retail-distribution-release.jks` + `keystore.properties` (random password). **Not in git. Back up both files** (encrypted USB + password manager): every future update must be signed with this key |
| APK vs AAB | An **APK** installs directly (sideloading, WhatsApp / Drive / USB). Google Play requires an **Android App Bundle (AAB)** (`gradlew bundleRelease`), signed with an upload key, Play then generates device APKs. Play publishing is not part of this stage |

## 10. Commands

```bash
# one-time: release signing key (outside the repository)
npm run android:keystore

# debug APK for the local test server (emulator / USB phone with adb reverse)
npm run android:debug
adb reverse tcp:3100 tcp:3100          # phone/emulator localhost:3100 -> this PC
npm run test:e2e -- --config playwright.android.config.ts   # device tests on a disposable test schema

# release APK for production (after deployment)
CAP_SERVER_URL=https://erp.example.lk npm run android:release      # bash
$env:CAP_SERVER_URL="https://erp.example.lk"; npm run android:release   # PowerShell

# open in Android Studio (run, logcat, emulator)
npm run android:open

# new icon / splash: replace mobile/assets/*.png (or re-render: npx tsx scripts/android-assets.ts), then
npx @capacitor/assets@4.0.0 generate --android --assetPath mobile/assets --iconBackgroundColor "#171717" --iconBackgroundColorDark "#171717" --splashBackgroundColor "#ffffff" --splashBackgroundColorDark "#ffffff"
```

**Installing on a phone:** copy `app-release.apk` to the phone (USB, Drive or WhatsApp to yourself), open it, allow "Install unknown apps" for the app you opened it from when Android asks, tap Install. Updates: build with a higher versionCode, install over the old app (same key), data and login stay. With USB debugging on: `adb install -r app-release.apk`.

## 11. Remaining issues

| Item | Status |
|---|---|
| Production deployment and final release APK | Next stage (needs the HTTPS address) |
| Test on the owner's phone and real printer | Not tested (no device / printer here) |
| Business logo for icon / splash | Waiting for the logo (placeholder in place) |
| Play Store (AAB, listing, privacy policy) | Not in this stage |
| Occasional "Connection terminated unexpectedly" from Neon (seen twice in long test runs) | A pooled database connection that Neon closed is used once and the request fails (the user sees "Something went wrong" and retries). Choose the pool settings with the hosting (serverless: Neon's serverless driver or a short idle timeout; long-running server: shorter `idleTimeoutMillis` / `maxLifetimeSeconds`) in the deployment stage |
