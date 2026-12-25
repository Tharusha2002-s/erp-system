/**
 * Read-only data integrity check: recomputes stock, invoice, payment,
 * purchase and cashbook figures from the underlying records and lists
 * anything that does not reconcile. Runs inside a READ ONLY transaction, so
 * it can never change data. Prints references and amounts, never secrets.
 *
 *   npm run db:integrity
 */
import "./lib/env";

import { Client } from "pg";
import { directUrlFrom } from "@/lib/db/direct-url";
import { INTEGRITY_CHECKS, runIntegrityChecks } from "@/lib/integrity/checks";

const schema = process.env.DATABASE_SCHEMA || "public";
if (!/^[a-z_][a-z0-9_]*$/.test(schema)) throw new Error("DATABASE_SCHEMA must be a plain identifier.");

async function main() {
  const client = new Client({ connectionString: directUrlFrom(process.env.DATABASE_URL) });
  await client.connect();
  let failed = 0;
  try {
    await client.query("BEGIN READ ONLY");
    await client.query(`SET LOCAL search_path TO "${schema}"`);
    const results = await runIntegrityChecks((sql) => client.query(sql));
    for (const { check, violations } of results) {
      const ok = violations.length === 0;
      if (!ok) failed++;
      console.log(`${ok ? "OK  " : "FAIL"}  ${check.id.padEnd(3)} ${check.rule}`);
      for (const v of violations.slice(0, 10)) console.log(`        ${JSON.stringify(v)}`);
      if (violations.length > 10) console.log(`        … ${violations.length - 10} more`);
    }
    await client.query("ROLLBACK");
  } finally {
    await client.end();
  }
  console.log(failed === 0 ? `\nAll ${INTEGRITY_CHECKS.length} checks reconcile.` : `\n${failed} check(s) failed.`);
  process.exitCode = failed === 0 ? 0 : 1;
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
