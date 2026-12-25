/**
 * The app is configured with ONE database URL: `DATABASE_URL`.
 *
 * For Neon that is normally the pooled address (host contains "-pooler"). The
 * Prisma CLI (migrations) and the db scripts need the direct address instead,
 * which is the same host without "-pooler", so it is derived here rather than
 * kept as a second secret. A URL without "-pooler" is returned unchanged, so a
 * plain PostgreSQL URL (local, CI) works too.
 *
 * No `server-only` import: CLI scripts and prisma.config.ts use this.
 */
export function directUrlFrom(databaseUrl: string | undefined): string | undefined {
  if (!databaseUrl) return databaseUrl;
  const parsed = new URL(databaseUrl);
  parsed.hostname = parsed.hostname.replace(/-pooler(?=\.)/, "");
  return parsed.toString();
}
