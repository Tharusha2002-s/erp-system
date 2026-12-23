import { Prisma } from "@/lib/generated/prisma/client";

const schema = process.env.DATABASE_SCHEMA || "public";
if (!/^[a-z_][a-z0-9_]*$/.test(schema)) {
  throw new Error("DATABASE_SCHEMA must be a plain lower-case identifier.");
}

/**
 * Schema-qualified table reference for raw SQL (`$queryRaw`). Prisma's own
 * queries are qualified by the driver adapter, but raw SQL would otherwise
 * always hit the connection's search_path ("public"). Table names come from
 * code only, never from user input.
 */
export function sqlTable(name: string): Prisma.Sql {
  if (!/^[a-z_][a-z0-9_]*$/.test(name)) throw new Error(`Invalid table name: ${name}`);
  return Prisma.raw(`"${schema}"."${name}"`);
}
