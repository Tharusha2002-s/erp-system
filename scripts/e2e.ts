/**
 * End-to-end test runner (authentication and dashboard).
 *
 *   npm run test:e2e            build, then test
 *   SKIP_BUILD=1 npm run test:e2e   reuse the existing .next build
 *
 * Runs against the real Neon database but in an ISOLATED, DISPOSABLE schema
 * (`e2e_auth`), so production data in "public" is never read or modified:
 *   1. create the schema by applying the real migrations to it
 *   2. seed reference data and create a throwaway owner with a random
 *      per-run password (dashboard tests add their own fixture rows)
 *   3. start the production server pointed at that schema
 *   4. run Playwright (installed Edge/Chrome, no browser download)
 *   5. stop the server, drop the test schema and delete the test images
 *      (Cloudinary folder retail-distribution/e2e-tests only)
 */
import "./lib/env";

import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { v2 as cloudinary } from "cloudinary";
import { Client } from "pg";
import { directUrlFrom } from "../lib/db/direct-url";

const SCHEMA = "e2e_auth";
// Product images uploaded by the tests go here and are deleted afterwards.
const CLOUDINARY_TEST_PREFIX = "retail-distribution/e2e-tests";
const PORT = Number(process.env.E2E_PORT ?? 3100);
const BASE_URL = `http://localhost:${PORT}`;
const node = process.execPath;
const BIN = {
  next: "node_modules/next/dist/bin/next",
  prisma: "node_modules/prisma/build/index.js",
  tsx: "node_modules/tsx/dist/cli.mjs",
  playwright: "node_modules/@playwright/test/cli.js",
};

if (!/^e2e_[a-z0-9_]+$/.test(SCHEMA)) throw new Error("Refusing to use a non-test schema.");
if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL must be set.");
}
const databaseUrl: string = process.env.DATABASE_URL;
const directUrl = directUrlFrom(databaseUrl) as string;

function withSchema(url: string, schema: string): string {
  const parsed = new URL(url);
  parsed.searchParams.set("schema", schema);
  return parsed.toString();
}

function run(label: string, args: string[], env: Record<string, string> = {}): void {
  console.log(`\n▶ ${label}`);
  const result = spawnSync(node, args, { stdio: "inherit", env: { ...process.env, ...env } });
  if (result.status !== 0) throw new Error(`${label} failed (exit ${result.status ?? result.signal}).`);
}

/** The runner's own database connection (direct), failing in 30 s instead of hanging on a dead network. */
const adminClient = () => new Client({ connectionString: directUrl, connectionTimeoutMillis: 30_000, keepAlive: true });

async function dropSchema(): Promise<void> {
  const client = adminClient();
  await client.connect();
  try {
    // Identifier is a fixed constant validated above.
    await client.query(`DROP SCHEMA IF EXISTS "${SCHEMA}" CASCADE`);
  } finally {
    await client.end();
  }
}

/** Deletes every Cloudinary asset the tests uploaded (test folder only). */
async function cleanCloudinary(): Promise<void> {
  if (!process.env.CLOUDINARY_API_SECRET) return;
  cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET,
    secure: true,
  });
  await cloudinary.api.delete_resources_by_prefix(`${CLOUDINARY_TEST_PREFIX}/`, { invalidate: true });
  for (const folder of [`${CLOUDINARY_TEST_PREFIX}/products`, CLOUDINARY_TEST_PREFIX]) {
    await cloudinary.api.delete_folder(folder).catch(() => undefined); // absent folder is fine
  }
}

async function waitForServer(server: ChildProcess): Promise<void> {
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    if (server.exitCode !== null) throw new Error(`Server exited early (code ${server.exitCode}).`);
    try {
      const response = await fetch(`${BASE_URL}/login`, { redirect: "manual" });
      if (response.status < 500) return;
    } catch {
      // not listening yet
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error("Server did not start within 90 seconds.");
}

function stopServer(server: ChildProcess): void {
  if (server.exitCode !== null || !server.pid) return;
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/pid", String(server.pid), "/T", "/F"], { stdio: "ignore" });
  } else {
    server.kill("SIGTERM");
  }
}

/** Network-level errors: the environment (internet, Neon, Cloudinary), not the application. */
const ENVIRONMENT_ERROR = /ECONNRESET|ETIMEDOUT|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ENETUNREACH|Connection terminated|connection timeout|timeout expired|ERR_NETWORK|ERR_INTERNET_DISCONNECTED|ERR_NAME_NOT_RESOLVED|NETWORK_IO_SUSPENDED|Can't reach database server|socket hang up/i;

/**
 * Before touching anything: can this PC reach Neon and Cloudinary? A dead or
 * very slow connection otherwise shows up later as dozens of confusing test
 * failures. Exits with code 2 and says it is the environment, not the app.
 */
async function preflight(): Promise<number> {
  console.log("▶ Checking the test environment (Neon, Cloudinary)");
  let lastError: unknown;
  let connectMs = 0;
  for (let attempt = 1; attempt <= 3; attempt++) {
    const started = Date.now();
    const client = adminClient();
    try {
      await client.connect();
      await client.query("select 1");
      connectMs = Date.now() - started;
      console.log(`  database reachable (${connectMs} ms to connect and query)`);
      if (Date.now() - started > 10_000) console.log("  warning: the connection is very slow; expect slow or timing-out tests");
      lastError = undefined;
      break;
    } catch (error) {
      lastError = error;
      console.log(`  database attempt ${attempt} failed: ${error instanceof Error ? error.message : error}`);
      await new Promise((resolve) => setTimeout(resolve, 3000));
    } finally {
      await client.end().catch(() => undefined);
    }
  }
  if (lastError) {
    console.error("\n✖ ENVIRONMENT PROBLEM: the Neon database can't be reached from this PC (check the internet connection, VPN or Neon status). No test was run; this is not an application failure.");
    process.exit(2);
  }
  if (process.env.CLOUDINARY_API_SECRET) {
    cloudinary.config({ cloud_name: process.env.CLOUDINARY_CLOUD_NAME, api_key: process.env.CLOUDINARY_API_KEY, api_secret: process.env.CLOUDINARY_API_SECRET, secure: true });
    try {
      await cloudinary.api.ping();
      console.log("  Cloudinary reachable");
    } catch (error) {
      const message = (error as { error?: { message?: string } }).error?.message ?? (error instanceof Error ? error.message : String(error));
      console.error(`\n✖ ENVIRONMENT PROBLEM: Cloudinary can't be reached (${message}). The product-photo tests need it. No test was run.`);
      process.exit(2);
    }
  }
  return connectMs;
}

/**
 * Windows: keep the PC awake while the suite runs (a sleeping PC suspends the
 * network and turns a 25-minute run into hours of timeouts). A child process
 * holds the standard "system required" request and ends with the run. Set
 * E2E_ALLOW_SLEEP=1 to skip.
 */
function keepAwake(): ChildProcess | undefined {
  if (process.platform !== "win32" || process.env.E2E_ALLOW_SLEEP) return undefined;
  const script = [
    "$sig = '[DllImport(\"kernel32.dll\")] public static extern uint SetThreadExecutionState(uint f);'",
    "Add-Type -Namespace E2E -Name Power -MemberDefinition $sig",
    "[E2E.Power]::SetThreadExecutionState([uint32]'0x80000001') | Out-Null",
    `while (Get-Process -Id ${process.pid} -ErrorAction SilentlyContinue) { Start-Sleep -Seconds 20 }`,
  ].join("; ");
  const child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { stdio: "ignore", windowsHide: true });
  child.on("error", () => undefined); // keep-awake is a convenience; never fail the run for it
  return child;
}

type PlaywrightResult = { status: string; error?: { message?: string }; errors?: { message?: string }[] };
type PlaywrightSpec = { title: string; file: string; line: number; tests: { status: string; results: PlaywrightResult[] }[] };
type PlaywrightSuite = { title: string; specs?: PlaywrightSpec[]; suites?: PlaywrightSuite[] };

/** Time to open a database connection and run one query, or null if it failed (network health check). */
async function connectTimeMs(): Promise<number | null> {
  const started = Date.now();
  const client = adminClient();
  try {
    await client.connect();
    await client.query("select 1");
    return Date.now() - started;
  } catch {
    return null;
  } finally {
    await client.end().catch(() => undefined);
  }
}

/** Totals and failures from Playwright's JSON report, each failure marked environmental or not. */
function printSummary(preflightMs: number, afterMs: number | null): void {
  const file = "test-results/e2e-results.json";
  if (!existsSync(file)) {
    console.log(`\n(No ${file}: Playwright didn't finish writing results.)`);
    return;
  }
  const report = JSON.parse(readFileSync(file, "utf8")) as { suites: PlaywrightSuite[]; stats: { expected: number; unexpected: number; flaky: number; skipped: number; duration: number } };
  const failures: { name: string; environment: boolean; message: string }[] = [];
  const walk = (suite: PlaywrightSuite, path: string[]) => {
    for (const spec of suite.specs ?? []) {
      for (const test of spec.tests) {
        if (test.status !== "unexpected") continue;
        const last = test.results.at(-1);
        const message = [last?.error?.message, ...(last?.errors ?? []).map((e) => e.message)].filter(Boolean).join(" | ").replace(/\u001b\[[0-9;]*m/g, "");
        failures.push({ name: `${spec.file}:${spec.line} › ${[...path, spec.title].filter(Boolean).join(" › ")}`, environment: ENVIRONMENT_ERROR.test(message), message: message.split("\n")[0].slice(0, 200) });
      }
    }
    for (const child of suite.suites ?? []) walk(child, [...path, child.title]);
  };
  for (const suite of report.suites) walk(suite, []);
  const { expected, unexpected, flaky, skipped, duration } = report.stats;
  console.log(`\n══ E2E summary: ${expected} passed, ${unexpected} failed, ${flaky} flaky, ${skipped} skipped / did not run · ${Math.round(duration / 60000)} min`);
  for (const f of failures) console.log(`  ${f.environment ? "[ENVIRONMENT]" : "[APPLICATION?]"} ${f.name}\n      ${f.message}`);
  if (failures.length > 0) {
    const env = failures.filter((f) => f.environment).length;
    console.log(`  ${env} of ${failures.length} failure(s) look environmental (network / database / suspended PC); the rest need investigating.`);
  }
  const slow = (ms: number | null) => ms === null || ms > 5000;
  console.log(`  Network: database connect ${preflightMs} ms before the run, ${afterMs === null ? "FAILED" : `${afterMs} ms`} after (normal: under ~2000 ms).`);
  if (failures.length > 0 && (slow(preflightMs) || slow(afterMs))) {
    console.log("  The connection to Neon was slow or failing: timeouts above (\"Timeout …\", \"element(s) not found\") are likely caused by the network. Re-run on a normal connection before treating them as application failures.");
  }
  console.log("  Full report: npx playwright show-report   (screenshots and traces of failures are in test-results/)");
}

async function main(): Promise<number> {
  const owner = {
    OWNER_NAME: "E2E Owner",
    OWNER_EMAIL: "owner@e2e.test",
    OWNER_PASSWORD: `E2e-${randomBytes(18).toString("base64url")}`,
  };
  const schemaEnv = { DATABASE_SCHEMA: SCHEMA, CLOUDINARY_PRODUCTS_FOLDER: `${CLOUDINARY_TEST_PREFIX}/products` };
  let server: ChildProcess | undefined;

  const awake = keepAwake();
  try {
    const preflightMs = await preflight();
    // The schema is disposable, so a setup step that fails (typically a dropped
    // connection mid-migration, Prisma P1017) is retried once from scratch.
    for (let attempt = 1; ; attempt++) {
      try {
        console.log(`▶ Resetting disposable schema "${SCHEMA}"`);
        await dropSchema();
        run("Apply migrations to test schema", [BIN.prisma, "migrate", "deploy"], {
          DATABASE_URL: withSchema(databaseUrl, SCHEMA),
        });
        run("Seed reference data into test schema", [BIN.tsx, "prisma/seed.ts"], schemaEnv);
        run("Create throwaway owner", [BIN.tsx, "scripts/owner.ts", "create"], { ...schemaEnv, ...owner });
        break;
      } catch (error) {
        if (attempt >= 2) {
          console.error("\n✖ Setting up the disposable test database failed twice. This is almost always the network to Neon (see the error above), not the application.");
          throw error;
        }
        console.log(`\n⚠ Test database setup failed (${error instanceof Error ? error.message : error}); retrying once from a clean schema.`);
      }
    }

    if (!process.env.SKIP_BUILD) run("Production build", [BIN.next, "build"]);

    console.log(`\n▶ Starting production server on ${BASE_URL}`);
    server = spawn(node, [BIN.next, "start", "-p", String(PORT)], {
      stdio: ["ignore", "inherit", "inherit"],
      env: { ...process.env, ...schemaEnv },
    });
    await waitForServer(server);

    const tests = spawnSync(node, [BIN.playwright, "test", ...process.argv.slice(2)], {
      stdio: "inherit",
      env: {
        ...process.env,
        ...schemaEnv,
        E2E_BASE_URL: BASE_URL,
        E2E_OWNER_NAME: owner.OWNER_NAME,
        E2E_OWNER_EMAIL: owner.OWNER_EMAIL,
        E2E_OWNER_PASSWORD: owner.OWNER_PASSWORD,
      },
    });
    printSummary(preflightMs, await connectTimeMs());
    return tests.status ?? 1;
  } finally {
    if (server) stopServer(server);
    awake?.kill();
    console.log(`\n▶ Dropping disposable schema "${SCHEMA}"`);
    await dropSchema().catch((error) => {
      console.error(`Could not drop "${SCHEMA}"; drop it manually:`, error);
    });
    console.log(`▶ Deleting test images under Cloudinary "${CLOUDINARY_TEST_PREFIX}/"`);
    await cleanCloudinary().catch((error) => {
      console.error(`Could not clean Cloudinary "${CLOUDINARY_TEST_PREFIX}/"; delete it manually:`, error);
    });
  }
}

main()
  .then((code) => process.exit(code))
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
