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
import { v2 as cloudinary } from "cloudinary";
import { Client } from "pg";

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
if (!process.env.DIRECT_URL || !process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL and DIRECT_URL must be set.");
}
const directUrl: string = process.env.DIRECT_URL;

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

async function dropSchema(): Promise<void> {
  const client = new Client({ connectionString: directUrl });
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

async function main(): Promise<number> {
  const owner = {
    OWNER_NAME: "E2E Owner",
    OWNER_EMAIL: "owner@e2e.test",
    OWNER_PASSWORD: `E2e-${randomBytes(18).toString("base64url")}`,
  };
  const schemaEnv = { DATABASE_SCHEMA: SCHEMA, CLOUDINARY_PRODUCTS_FOLDER: `${CLOUDINARY_TEST_PREFIX}/products` };
  let server: ChildProcess | undefined;

  try {
    console.log(`▶ Resetting disposable schema "${SCHEMA}"`);
    await dropSchema();
    run("Apply migrations to test schema", [BIN.prisma, "migrate", "deploy"], {
      DIRECT_URL: withSchema(directUrl, SCHEMA),
    });
    run("Seed reference data into test schema", [BIN.tsx, "prisma/seed.ts"], schemaEnv);
    run("Create throwaway owner", [BIN.tsx, "scripts/owner.ts", "create"], { ...schemaEnv, ...owner });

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
    return tests.status ?? 1;
  } finally {
    if (server) stopServer(server);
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
