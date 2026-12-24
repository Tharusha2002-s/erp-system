import type { Cell, ReportTable } from "@/lib/finance/reports";

/**
 * The four "Report summary" cards of the A4 report layout, taken only from
 * figures the report already computed on the server (its totals row and
 * summary lines): nothing is recalculated or invented here.
 */
export type DocumentCard = { label: string; value: string; negative?: boolean };

const NUMERIC: Cell["kind"][] = ["money", "signed", "qty"];

export function documentCards(report: ReportTable, recordCount: number, format: (cell: Cell) => string, max = 4): DocumentCard[] {
  const cards: (DocumentCard & { strong: boolean; order: number })[] = [];
  report.columns.forEach((col, order) => {
    const cell = report.totals?.[col.key];
    if (!cell || !NUMERIC.includes(cell.kind)) return;
    cards.push({ label: `Total ${col.label.toLowerCase()}`, value: format(cell), negative: cell.text.startsWith("-"), strong: cell.tone === "strong", order });
  });
  // More totals than cards: keep the emphasised ones, then the rest in column order.
  const picked = cards.length > max ? [...cards].sort((a, b) => Number(b.strong) - Number(a.strong) || a.order - b.order).slice(0, max).sort((a, b) => a.order - b.order) : cards;
  const result: DocumentCard[] = picked.map(({ label, value, negative }) => ({ label, value, ...(negative ? { negative } : {}) }));
  if (result.length < max && report.summary) {
    const lines = [...report.summary].sort((a, b) => Number(Boolean(b.strong)) - Number(Boolean(a.strong)));
    for (const line of lines) {
      if (result.length >= max) break;
      const label = line.label.trim();
      if (result.some((c) => c.label === label)) continue;
      const value = format({ text: line.value, kind: "money" });
      result.push({ label, value, ...(line.value.startsWith("-") ? { negative: true } : {}) });
    }
  }
  if (result.length < max && report.columns.length > 0) result.push({ label: "Records", value: recordCount.toLocaleString("en-LK") });
  return result;
}

/** Wide tables print on landscape A4; the rest on portrait (the template). */
export function prefersLandscape(report: ReportTable): boolean {
  return report.columns.length > 7;
}
