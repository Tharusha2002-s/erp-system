import { FileSpreadsheet } from "lucide-react";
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
