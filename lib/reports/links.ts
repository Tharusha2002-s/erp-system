import type { Period } from "./period";

type Raw = Record<string, string | string[] | undefined>;
const first = (raw: Raw, key: string) => {
  const v = raw[key];
  return (Array.isArray(v) ? v[0] : v) ?? "";
};

/** The period as URL params: a preset alone, or custom with its dates. */
export function periodQuery(p: Period): string {
  return p.preset === "custom" ? `period=custom&from=${p.from}&to=${p.to}` : `period=${p.preset}`;
}

/** Stage 9 finance report names -> Stage 10 report kinds. */
const LEGACY: Record<string, string> = {
  "profit-loss": "profit-loss",
  receivables: "receivables",
  payables: "payables",
  "shop-payments": "shop-payments",
  "supplier-payments": "supplier-payments",
  adjustments: "adjustments",
  expenses: "expenses",
  cashbook: "cashbook",
  statement: "shop-statement",
  "gross-profit": "profit-by-product",
  "sales-collections": "sales-trend",
  "purchases-payments": "purchases-trend",
};

/**
 * Old /reports?report=X links (bookmarks, Stage 9 pages) open the same report
 * in /reports/view with their filters; from/to become a custom period.
 * Returns null when the URL is not a legacy report link.
 */
export function legacyReportHref(raw: Raw): string | null {
  const kind = LEGACY[first(raw, "report")];
  if (!kind) return null;
  const q = new URLSearchParams({ report: kind });
  for (const key of ["from", "to", "shop", "supplier", "method", "type", "category"]) {
    const v = first(raw, key);
    if (v) q.set(key, v);
  }
  if (first(raw, "group") === "shop" && kind === "profit-by-product") q.set("report", "profit-by-shop");
  return `/reports/view?${q.toString()}`;
}
