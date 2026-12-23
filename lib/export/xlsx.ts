import { strToU8, zipSync } from "fflate";

/**
 * Minimal Excel (.xlsx, Office Open XML) writer. Numbers stay numbers (so
 * totals can be re-summed in Excel), dates are real dates, money and
 * quantities get number formats, headers and totals are bold. No formulas,
 * no external data, no macros. Built on fflate's zip only.
 */

export type XlsxValue =
  | { t: "text"; v: string }
  | { t: "number"; v: number; style?: "money" | "price" | "qty" | "int" }
  | { t: "date"; v: string } // YYYY-MM-DD
  | null;

export type XlsxSheet = {
  name: string;
  /** Lines above the table (title, description, period), first one bold. */
  heading?: string[];
  columns: { label: string; width?: number }[];
  rows: XlsxValue[][];
  totals?: XlsxValue[];
  /** Label / value lines after the table (e.g. a profit and loss summary). */
  summary?: { label: string; value: XlsxValue; bold?: boolean }[];
};

// Style ids in styles.xml (cellXfs order).
const STYLE = { text: 0, bold: 1, money: 2, moneyBold: 3, date: 4, qty: 5, price: 6, int: 7, intBold: 8, title: 9 } as const;

const esc = (s: string) =>
  s
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

/** Column letters: 0 -> A, 25 -> Z, 26 -> AA. */
export function columnName(index: number): string {
  let n = index + 1;
  let name = "";
  while (n > 0) {
    const r = (n - 1) % 26;
    name = String.fromCharCode(65 + r) + name;
    n = Math.floor((n - 1) / 26);
  }
  return name;
}

/** Excel date serial (days since 1899-12-30, the 1900 date system). */
export function excelDate(day: string): number {
  return Math.round((Date.parse(`${day}T00:00:00Z`) - Date.UTC(1899, 11, 30)) / 86_400_000);
}

function cell(ref: string, value: XlsxValue, bold = false): string {
  if (!value) return "";
  if (value.t === "text") {
    if (value.v === "") return "";
    return `<c r="${ref}" t="inlineStr"${bold ? ` s="${STYLE.bold}"` : ""}><is><t xml:space="preserve">${esc(value.v)}</t></is></c>`;
  }
  if (value.t === "date") return `<c r="${ref}" s="${STYLE.date}"><v>${excelDate(value.v)}</v></c>`;
  if (!Number.isFinite(value.v)) return "";
  const style =
    value.style === "money" ? (bold ? STYLE.moneyBold : STYLE.money) : value.style === "price" ? STYLE.price : value.style === "qty" ? STYLE.qty : bold ? STYLE.intBold : STYLE.int;
  return `<c r="${ref}" s="${style}"><v>${value.v}</v></c>`;
}

function sheetXml(sheet: XlsxSheet): string {
  const lines: string[] = [];
  let r = 0;
  const row = (cells: XlsxValue[], bold = false, titleRow = false) => {
    r++;
    const xml = cells.map((value, c) => (titleRow && value?.t === "text" ? `<c r="${columnName(c)}${r}" t="inlineStr" s="${STYLE.title}"><is><t xml:space="preserve">${esc(value.v)}</t></is></c>` : cell(`${columnName(c)}${r}`, value, bold))).join("");
    lines.push(`<row r="${r}">${xml}</row>`);
  };
  (sheet.heading ?? []).forEach((text, i) => row([{ t: "text", v: text }], false, i === 0));
  if (sheet.heading?.length) r++; // blank line
  const headerRow = r + 1;
  if (sheet.columns.length > 0) {
    row(sheet.columns.map((c) => ({ t: "text", v: c.label })), true);
    for (const cells of sheet.rows) row(cells);
    if (sheet.totals) row(sheet.totals, true);
  }
  if (sheet.summary?.length) {
    r++;
    for (const line of sheet.summary) row([{ t: "text", v: line.label }, line.value], Boolean(line.bold));
  }
  const widths = sheet.columns.length > 0 ? sheet.columns : [{ label: "", width: 48 }, { label: "", width: 18 }];
  const cols = `<cols>${widths.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${c.width ?? Math.min(Math.max(c.label.length + 4, 12), 60)}" customWidth="1"/>`).join("")}</cols>`;
  const freeze =
    sheet.columns.length > 0
      ? `<sheetViews><sheetView workbookViewId="0"><pane ySplit="${headerRow}" topLeftCell="A${headerRow + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`
      : "";
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${freeze}${cols}<sheetData>${lines.join("")}</sheetData></worksheet>`;
}

const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="4"><numFmt numFmtId="164" formatCode="#,##0.00"/><numFmt numFmtId="165" formatCode="yyyy-mm-dd"/><numFmt numFmtId="166" formatCode="#,##0.###"/><numFmt numFmtId="167" formatCode="#,##0.00##"/></numFmts>
<fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="14"/><name val="Calibri"/></font></fonts>
<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="10">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="164" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>
<xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="166" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="167" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="1" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="1" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>
<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

/** Excel sheet names: max 31 characters, none of []:*?/\ and unique. */
function sheetName(name: string, used: Set<string>): string {
  const base = name.replace(/[[\]:*?/\\]/g, " ").trim().slice(0, 31) || "Sheet";
  let candidate = base;
  for (let i = 2; used.has(candidate.toLowerCase()); i++) candidate = `${base.slice(0, 28)} ${i}`;
  used.add(candidate.toLowerCase());
  return candidate;
}

export function buildXlsx(sheets: XlsxSheet[]): Uint8Array {
  const used = new Set<string>();
  const names = sheets.map((s) => sheetName(s.name, used));
  const files: Record<string, Uint8Array> = {
    "[Content_Types].xml": strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets
        .map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`)
        .join("")}</Types>`,
    ),
    "_rels/.rels": strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    ),
    "xl/workbook.xml": strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${names
        .map((n, i) => `<sheet name="${esc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
        .join("")}</sheets></workbook>`,
    ),
    "xl/_rels/workbook.xml.rels": strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets
        .map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`)
        .join("")}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    ),
    "xl/styles.xml": strToU8(STYLES),
  };
  sheets.forEach((sheet, i) => {
    files[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(sheetXml(sheet));
  });
  return zipSync(files, { level: 6 });
}

/** A safe download file name: "profit-and-loss_2026-12-01_2026-12-23.xlsx". */
export function xlsxFileName(...parts: string[]): string {
  return `${parts
    .filter(Boolean)
    .map((p) =>
      p
        .toLowerCase()
        .replace(/[^a-z0-9-]+/g, "-")
        .replace(/^-+|-+$/g, ""),
    )
    .filter(Boolean)
    .join("_")}.xlsx`;
}
