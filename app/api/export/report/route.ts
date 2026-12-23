import { exportReport } from "@/lib/export/report-export";

/**
 * Excel download of a report: GET /api/export/report?scope=finance|inventory&report=...
 * with the same filters as the report page. Owner session required
 * (exportReport verifies it). Never cached.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const raw = Object.fromEntries(url.searchParams.entries());
  const result = await exportReport(raw);
  if ("error" in result) return new Response(result.error, { status: 400, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  return new Response(result.bytes as BodyInit, {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${result.fileName}"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
