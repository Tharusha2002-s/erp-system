import { FileSpreadsheet, FileText } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { RawSearchParams } from "@/lib/list-params";

/** Downloads the current report (same filters) as an Excel workbook. */
export function ExcelExportButton({ scope, raw }: { scope: "finance" | "inventory"; raw: RawSearchParams }) {
  const query = new URLSearchParams({ scope });
  for (const [key, value] of Object.entries(raw)) {
    if (key === "scope" || key === "page" || value === undefined) continue;
    for (const v of Array.isArray(value) ? value : [value]) if (v) query.append(key, v);
  }
  return (
    <Button asChild variant="outline" className="h-9 px-3 print:hidden">
      <a href={`/api/export/report?${query.toString()}`} download data-testid="excel-export">
        <FileSpreadsheet aria-hidden />
        Excel
      </a>
    </Button>
  );
}

/** CSV and Excel downloads of a Stage 10 report (same report and filters as the page). */
export function ReportExportButtons({ raw }: { raw: RawSearchParams }) {
  const href = (format: "csv" | "xlsx") => {
    const query = new URLSearchParams({ scope: "reports", format });
    for (const [key, value] of Object.entries(raw)) {
      if (["scope", "format", "page", "all"].includes(key) || value === undefined) continue;
      for (const v of Array.isArray(value) ? value : [value]) if (v) query.append(key, v);
    }
    return `/api/export/report?${query.toString()}`;
  };
  return (
    <>
      <Button asChild variant="outline" className="h-9 px-3 print:hidden">
        <a href={href("csv")} download data-testid="csv-export">
          <FileText aria-hidden />
          CSV
        </a>
      </Button>
      <Button asChild variant="outline" className="h-9 px-3 print:hidden">
        <a href={href("xlsx")} download data-testid="excel-export">
          <FileSpreadsheet aria-hidden />
          Excel
        </a>
      </Button>
    </>
  );
}
