import { writeAuditLog } from "@/lib/audit";
import { verifySession } from "@/lib/auth/dal";
import { getRequestMeta } from "@/lib/auth/request-meta";
import { exportReport } from "@/lib/export/report-export";

/**
 * Report download: GET /api/export/report?scope=reports&format=csv|xlsx&report=...
 * (Stage 10 reports), or scope=finance|inventory (Excel), with the same filters
 * as the report page. Owner session required (exportReport verifies it).
 * Never cached.
 *
 * Every successful export is written to the audit log (who, when, which report,
 * period and filters, file name; never the figures): exports take costs,
 * profit and balances out of the system as files.
 */
const LOGGED_PARAMS = ["scope", "format", "report", "period", "from", "to", "shop", "supplier", "product", "category", "status", "payment", "pstatus", "type", "method", "direction", "state", "grain", "group", "q"];

export async function GET(request: Request) {
  const url = new URL(request.url);
  const raw = Object.fromEntries(url.searchParams.entries());
  const result = await exportReport(raw);
  if ("error" in result) return new Response(result.error, { status: 400, headers: { "Content-Type": "text/plain; charset=utf-8" } });

  const [{ user }, meta] = await Promise.all([verifySession(), getRequestMeta()]);
  const filters = Object.fromEntries(LOGGED_PARAMS.filter((key) => raw[key]).map((key) => [key, String(raw[key]).slice(0, 100)]));
  await writeAuditLog({
    actorId: user.id,
    action: "report.export",
    entityType: "report",
    entityId: `${filters.scope ?? "finance"}:${filters.report ?? "default"}`.slice(0, 100),
    after: { ...filters, fileName: result.fileName, bytes: result.bytes.byteLength },
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
  });

  return new Response(result.bytes as BodyInit, {
    headers: {
      "Content-Type": result.contentType,
      "Content-Disposition": `attachment; filename="${result.fileName}"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
