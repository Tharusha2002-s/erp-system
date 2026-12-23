import type { Cell, ReportTable } from "@/lib/finance/reports";

/**
 * CSV export of a report table (Stage 10). UTF-8 with a byte-order mark so
 * Excel opens Sinhala text correctly; CRLF line ends (RFC 4180). Amounts stay
 * plain numbers (1250.50) so they can be summed; the heading says the currency.
 * Text that a spreadsheet would run as a formula (= + - @) is prefixed with
 * an apostrophe (CSV injection guard); numbers are never altered.
 */

const NUMERIC = new Set<Cell["kind"]>(["money", "signed", "price", "qty"]);

export function csvField(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

export function csvText(text: string): string {
  return /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
}

function cellValue(cell: Cell | undefined, numericColumn: boolean): string {
  if (!cell || cell.text === "" || cell.text === "—") return "";
  if (NUMERIC.has(cell.kind) || cell.kind === "date" || cell.kind === "month") return cell.text;
  if (numericColumn && /^-?\d+(\.\d+)?%?$/.test(cell.text)) return cell.text;
  return csvText(cell.text);
}

const line = (fields: string[]) => fields.map(csvField).join(",");

export function buildCsv(table: ReportTable, heading: string[]): string {
  const numeric = table.columns.map((c) => c.align === "right");
  const out: string[] = [];
  for (const h of [table.title, ...heading, table.description]) if (h) out.push(line([csvText(h)]));
  out.push("");
  out.push(line(table.columns.map((c) => c.label)));
  for (const row of table.rows) out.push(line(table.columns.map((c, i) => cellValue(row[c.key], numeric[i]))));
  if (table.totals) out.push(line(table.columns.map((c, i) => cellValue(table.totals![c.key], numeric[i]))));
  if (table.summary?.length) {
    out.push("");
    for (const s of table.summary) out.push(line([csvText(s.label.trim()), s.value]));
  }
  if (table.note) {
    out.push("");
    out.push(line([csvText(table.note)]));
  }
  return `\uFEFF${out.join("\r\n")}\r\n`;
}

export function csvFileName(...parts: string[]): string {
  return `${parts
    .filter(Boolean)
    .map((p) =>
      p
        .toLowerCase()
        .replace(/[^a-z0-9-]+/g, "-")
        .replace(/^-+|-+$/g, ""),
    )
    .filter(Boolean)
    .join("_")}.csv`;
}
