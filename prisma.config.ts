import { config } from "dotenv";
import { defineConfig } from "prisma/config";

// The Prisma CLI does not read .env.local on its own. Load it here (and .env
// as a fallback) so migrate/studio/db commands use the same secrets as Next.js.
config({ path: ".env.local", quiet: true });
config({ quiet: true });

/**
 * Prisma's migration engine gives up connecting after 5 s by default. Neon
 * waking an idle compute (or a slow TLS handshake) can exceed that, causing
 * intermittent P1001 "Can't reach database server" errors. Allow 30 s unless
 * the URL already sets its own value.
 */
function withConnectTimeout(url: string | undefined): string | undefined {
  if (!url) return url;
  const parsed = new URL(url);
  if (!parsed.searchParams.has("connect_timeout")) {
    parsed.searchParams.set("connect_timeout", "30");
  }
  return parsed.toString();
}

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
    seed: "tsx prisma/seed.ts",
  },
  datasource: {
    // CLI only (migrations, introspection, studio): use Neon's DIRECT
    // (non-pooled) connection. The running app uses the pooled DATABASE_URL
    // via the driver adapter in lib/db/create-client.ts.
    url: withConnectTimeout(process.env.DIRECT_URL),
  },
});
