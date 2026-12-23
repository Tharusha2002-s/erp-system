import type { Cell, Column, ReportTable } from "@/lib/finance/reports";

/** Cell and table helpers for report builders (pure). */

export const ROW_CAP = 5000;

const str = (v: unknown) => (v === null || v === undefined ? "" : typeof v === "string" ? v : String(v));

export const text = (v: unknown, href?: string, tone?: Cell["tone"]): Cell => ({ text: str(v) || "—", href, tone });
export const money = (v: unknown, tone?: Cell["tone"]): Cell => ({ text: str(v) || "0", kind: "money", tone });
export const qty = (v: unknown): Cell => ({ text: str(v) || "0", kind: "qty" });
export const price = (v: unknown): Cell => ({ text: str(v) || "0", kind: "price" });
export const day = (v: unknown): Cell => (str(v) ? { text: str(v).slice(0, 10), kind: "date" } : { text: "—" });
export const int = (v: unknown): Cell => ({ text: String(Number(v ?? 0)) });
export const pct = (part: number, whole: number): Cell => ({ text: whole === 0 ? "—" : `${((part / whole) * 100).toFixed(1)}%` });

export const col = (key: string, label: string, right = false): Column => ({ key, label, ...(right ? { align: "right" as const } : {}) });

export function table(input: Omit<ReportTable, "empty"> & { empty?: string }): ReportTable {
  return { empty: "Nothing matches these filters for this period.", ...input };
}

/** Exact decimal sum of DB numeric strings (2 or 3 dp), returned as a fixed string. */
export function sum(values: unknown[], scale = 2): string {
  const factor = 10n ** BigInt(scale);
  let total = 0n;
  for (const v of values) {
    const s = str(v);
    if (!s) continue;
    const neg = s.startsWith("-");
    const [i, f = ""] = (neg ? s.slice(1) : s).split(".");
    const units = BigInt(i || "0") * factor + BigInt((f + "0".repeat(scale)).slice(0, scale) || "0");
    total += neg ? -units : units;
  }
  const neg = total < 0n;
  const abs = neg ? -total : total;
  const whole = abs / factor;
  const frac = (abs % factor).toString().padStart(scale, "0");
  return `${neg ? "-" : ""}${whole}${scale > 0 ? `.${frac}` : ""}`;
}
