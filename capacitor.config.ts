import type { CapacitorConfig } from "@capacitor/cli";

/**
 * Android app (Stage 12): a Capacitor shell that loads the HOSTED Next.js
 * application. All business logic, database access and secrets stay on the
 * server; the APK contains no credentials, only the site address below.
 *
 * The address comes from CAP_SERVER_URL at `cap sync` time (use the scripts in
 * scripts/android.ts, which validate it):
 *   - release builds: the production HTTPS address (required, never HTTP)
 *   - debug builds:   http://localhost:3100 = the local test server, reached
 *                     from the emulator / USB phone through `adb reverse`
 *                     (plain HTTP is allowed for localhost in debug builds only,
 *                     see android/app/src/debug/res/xml/network_security_config.xml)
 */
const serverUrl = process.env.CAP_SERVER_URL || "http://localhost:3100";

const config: CapacitorConfig = {
  appId: "lk.retaildistribution.inventory",
  appName: "Retail Distribution",
  // Local files bundled in the APK (built from mobile/src by scripts/android.ts):
  // only the "can't reach the server" page.
  webDir: "mobile/www",
  server: {
    url: serverUrl,
    // Shown when the site can't be loaded (no connection, server down, HTTP error).
    errorPath: "error.html",
  },
  android: {
    // Plain-HTTP pages may not load HTTPS-page resources and vice versa.
    allowMixedContent: false,
    // Lets the site tell it is running inside the app (no secrets).
    appendUserAgent: "RetailDistributionApp",
  },
  plugins: {
    SystemBars: {
      // The site asks for viewport-fit=cover and pads itself with env(safe-area-inset-*).
      insetsHandling: "native",
      initialViewportFitValueHint: "cover",
      // Dark status-bar icons on the app's light header.
      style: "LIGHT",
    },
    SplashScreen: {
      // Hidden by the site as soon as it has rendered (or by the error page);
      // after 10 s it hides anyway so a slow network never leaves a stuck splash.
      launchAutoHide: true,
      launchShowDuration: 10_000,
      backgroundColor: "#ffffff",
      showSpinner: false,
    },
    BluetoothLe: {
      displayStrings: {
        scanning: "Looking for printers…",
        cancel: "Cancel",
        availableDevices: "Bluetooth printers",
        noDeviceFound: "No printer found. Turn the printer on and keep it close.",
      },
    },
  },
};

export default config;
