import { config } from "dotenv";
import { defineConfig } from "prisma/config";

// The Prisma CLI does not read .env.local on its own. Load it here (and .env
// as a fallback) so migrate/studio/db commands use the same secrets as Next.js.
config({ path: ".env.local", quiet: true });
config({ quiet: true });

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
  },
  datasource: {
    // CLI only (migrations, introspection, studio): use Neon's DIRECT
    // (non-pooled) connection. The running app uses the pooled DATABASE_URL
    // via the driver adapter in lib/prisma.ts.
    url: process.env.DIRECT_URL,
  },
});
