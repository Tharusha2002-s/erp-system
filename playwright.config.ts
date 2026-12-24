import { defineConfig, devices } from "@playwright/test";

// Run through `npm run test:e2e`, which prepares an isolated database schema,
// a throwaway owner and the production server, then sets E2E_* variables.
export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: false,
  workers: 1, // tests share one owner account and login rate-limit state
  retries: 0,
  // list: live progress; html: browsable report with failure screenshots and
  // traces (npx playwright show-report); json: read by scripts/e2e.ts for its
  // end-of-run summary, so results survive even if console output is cut off.
  reporter: [["list"], ["html", { open: "never", outputFolder: "playwright-report" }], ["json", { outputFile: "test-results/e2e-results.json" }]],
  timeout: 60_000,
  // Real database over the network: opening a new connection to Neon can take
  // several seconds on some networks (observed through a VPN), so allow more
  // than Playwright's 5 s default per assertion.
  expect: { timeout: 15_000 },
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3100",
    // Use the locally installed browser instead of downloading one.
    channel: process.env.E2E_BROWSER_CHANNEL ?? "msedge",
    headless: true,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Edge"], channel: process.env.E2E_BROWSER_CHANNEL ?? "msedge" } },
  ],
});
