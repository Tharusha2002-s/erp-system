import { v2 as cloudinary } from "cloudinary";
import { Client, Pool, type PoolClient } from "pg";
import { directUrlFrom } from "../../../lib/db/direct-url";

/** The disposable e2e schema; refuses anything else so tests can never touch real data. */
function testSchema(): string {
  const schema = process.env.DATABASE_SCHEMA ?? "";
  if (!/^e2e_[a-z0-9_]+$/.test(schema)) throw new Error("Refusing to query outside an e2e_ schema.");
  return schema;
}

/**
 * Connection settings for test fixtures: the direct Neon connection, pinned to
 * the e2e schema at connect time, with a connect timeout so a dead network
 * fails in 30 s instead of hanging the run.
 */
export function testDbConfig() {
  return {
    connectionString: directUrlFrom(process.env.DATABASE_URL),
    connectionTimeoutMillis: 30_000,
    keepAlive: true,
    options: `-c search_path=${testSchema()}`,
  };
}

// One small pool per test worker: a TLS handshake to Neon costs 0.5 s to many
// seconds on a slow link, so fixtures reuse connections instead of opening one
// per query.
let pool: Pool | undefined;
function testPool(): Pool {
  if (!pool) {
    pool = new Pool({ ...testDbConfig(), max: 4, idleTimeoutMillis: 30_000, allowExitOnIdle: true });
    pool.on("error", () => undefined); // an idle connection dropped by Neon is simply replaced
  }
  return pool;
}

/** Errors raised while CONNECTING (no SQL sent yet), which are safe to retry. */
function isConnectError(error: unknown): boolean {
  const text = error instanceof Error ? `${(error as { code?: string }).code ?? ""} ${error.message}` : String(error);
  return /ECONNRESET|ETIMEDOUT|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|Connection terminated|timeout expired|connection timeout/i.test(text);
}

async function connect(): Promise<PoolClient> {
  try {
    return await testPool().connect();
  } catch (error) {
    if (!isConnectError(error)) throw error;
    await new Promise((resolve) => setTimeout(resolve, 2000));
    return testPool().connect(); // one retry; a second failure is reported as is
  }
}

/** Runs SQL against the DISPOSABLE e2e schema only. Query errors are never retried. */
export async function withTestDb<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await connect();
  let failed = false;
  try {
    return await fn(client);
  } catch (error) {
    failed = true;
    throw error;
  } finally {
    client.release(failed); // a client that saw an error is discarded, never reused
  }
}

/** A dedicated client (e.g. for a fixture transaction); the caller ends it. */
export function newTestClient(): Client {
  return new Client(testDbConfig());
}

export async function queryOne<T extends Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T | undefined> {
  return withTestDb(async (client) => (await client.query<T>(sql, params)).rows[0]);
}

/** Whether an image exists in Cloudinary (admin API, test process only). */
export async function cloudinaryImageExists(publicId: string): Promise<boolean> {
  cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET,
    secure: true,
  });
  try {
    await cloudinary.api.resource(publicId);
    return true;
  } catch (error) {
    const code = (error as { error?: { http_code?: number } }).error?.http_code;
    if (code === 404) return false;
    throw error;
  }
}
