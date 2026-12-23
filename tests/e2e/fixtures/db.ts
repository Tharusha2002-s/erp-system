import { v2 as cloudinary } from "cloudinary";
import { Client } from "pg";

/** Runs SQL against the DISPOSABLE e2e schema only. */
export async function withTestDb<T>(fn: (client: Client) => Promise<T>): Promise<T> {
  const schema = process.env.DATABASE_SCHEMA ?? "";
  if (!/^e2e_[a-z0-9_]+$/.test(schema)) throw new Error("Refusing to query outside an e2e_ schema.");
  const client = new Client({ connectionString: process.env.DIRECT_URL });
  await client.connect();
  try {
    await client.query(`SET search_path TO "${schema}"`);
    return await fn(client);
  } finally {
    await client.end();
  }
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
