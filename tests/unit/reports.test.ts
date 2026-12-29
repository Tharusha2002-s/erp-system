import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildCsv, csvField, csvFileName, csvText } from "../../lib/export/csv";
import type { ReportTable } from "../../lib/finance/reports";
import { ALL_REPORTS, REPORT_CATEGORIES, reportDef } from "../../lib/reports/catalog";
import { sum } from "../../lib/reports/cells";
import { FILTER_FIELDS, describeFilters } from "../../lib/reports/filter-fields";
import { parseReportFilters } from "../../lib/reports/filters";
import { legacyReportHref, periodQuery } from "../../lib/reports/links";
import { addDays, autoGrain, buckets, resolvePeriod, weekStart } from "../../lib/reports/period";

const TODAY = "2026-12-23"; // a Wednesday

describe("report periods", () => {
  it("resolves the presets against the business day", () => {
    assert.deepEqual(resolvePeriod({ preset: "today" }, TODAY), { preset: "today", from: TODAY, to: TODAY });
    assert.deepEqual(resolvePeriod({ preset: "yesterday" }, TODAY), { preset: "yesterday", from: "2026-12-22", to: "2026-12-22" });
    assert.deepEqual(resolvePeriod({ preset: "this-week" }, TODAY), { preset: "this-week", from: "2026-12-21", to: TODAY }); // Monday
    assert.deepEqual(resolvePeriod({ preset: "this-month" }, TODAY), { preset: "this-month", from: "2026-12-01", to: TODAY });
    assert.deepEqual(resolvePeriod({ preset: "last-month" }, TODAY), { preset: "last-month", from: "2026-11-01", to: "2026-11-30" });
    assert.deepEqual(resolvePeriod({ preset: "this-year" }, TODAY), { preset: "this-year", from: "2026-01-01", to: TODAY });
  });

  it("last month across a year end and in a leap year", () => {
    assert.deepEqual(resolvePeriod({ preset: "last-month" }, "2027-01-05"), { preset: "last-month", from: "2026-12-01", to: "2026-12-31" });
    assert.deepEqual(resolvePeriod({ preset: "last-month" }, "2028-03-10"), { preset: "last-month", from: "2028-02-01", to: "2028-02-29" });
  });

  it("defaults to this month; custom ranges are ordered and may reach into the future (T133)", () => {
    assert.equal(resolvePeriod({}, TODAY).preset, "this-month");
    assert.deepEqual(resolvePeriod({ from: "2026-12-10", to: "2026-12-01" }, TODAY), { preset: "custom", from: "2026-12-01", to: "2026-12-10" });
    assert.deepEqual(resolvePeriod({ preset: "custom", from: "2026-12-01", to: "2027-06-01" }, TODAY), { preset: "custom", from: "2026-12-01", to: "2027-06-01" });
    assert.deepEqual(resolvePeriod({ preset: "custom", from: "2026-02-30", to: "nope" }, TODAY), { preset: "custom", from: "2026-12-01", to: TODAY });
    assert.equal(resolvePeriod({ preset: "forever" }, TODAY).preset, "this-month");
  });

  it("weeks start on Monday, like PostgreSQL date_trunc", () => {
    assert.equal(weekStart("2026-12-27"), "2026-12-21"); // Sunday
    assert.equal(weekStart("2026-12-21"), "2026-12-21");
    assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  });

  it("buckets cover the whole period, empty ones included", () => {
    assert.deepEqual(buckets({ from: "2026-12-30", to: "2027-01-02" }, "day"), ["2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02"]);
    assert.deepEqual(buckets({ from: "2026-12-23", to: "2027-01-06" }, "week"), ["2026-12-21", "2026-12-28", "2027-01-04"]);
    assert.deepEqual(buckets({ from: "2026-11-15", to: "2027-02-01" }, "month"), ["2026-11-01", "2026-12-01", "2027-01-01", "2027-02-01"]);
    assert.equal(autoGrain({ from: "2026-12-01", to: "2026-12-23" }), "day");
    assert.equal(autoGrain({ from: "2026-07-01", to: "2026-12-23" }), "week");
    assert.equal(autoGrain({ from: "2026-01-01", to: "2026-12-23" }), "month");
  });
});

describe("report catalogue and filters", () => {
  it("has 14 categories and unique report kinds", () => {
    assert.equal(REPORT_CATEGORIES.length, 14);
    assert.equal(new Set(ALL_REPORTS.map((r) => r.kind)).size, ALL_REPORTS.length);
    for (const r of ALL_REPORTS) for (const f of r.filters) assert.ok(f === "period" || f in FILTER_FIELDS, `${r.kind}: ${f}`);
  });

  it("reads only the filters the report declares, and only valid values", () => {
    const shop = "0193f000-0000-7000-8000-000000000001";
    const f = parseReportFilters({ report: "sales-lines", shop, supplier: shop, status: "voided", payment: "PAID", method: "CASH", page: "3" }, TODAY);
    assert.equal(f.def.kind, "sales-lines");
    assert.equal(f.shop, shop);
    assert.equal(f.supplier, ""); // not a sales-lines filter
    assert.equal(f.method, "");
    assert.equal(f.invoiceStatus, "voided");
    assert.equal(f.paymentStatus, "PAID");
    assert.equal(f.page, 3);

    const bad = parseReportFilters({ report: "nope", shop: "x' OR 1=1", status: "bogus", page: "-1" }, TODAY);
    assert.equal(bad.def.kind, "sales-trend");
    assert.equal(bad.shop, "");
    assert.equal(bad.invoiceStatus, "posted");
    assert.equal(bad.page, 1);

    const cash = parseReportFilters({ report: "shop-payments", status: "voided", method: "BITCOIN" }, TODAY);
    assert.equal(cash.recordStatus, "voided");
    assert.equal(cash.method, "");
  });

  it("describes the period and non-default filters for print and export", () => {
    const shop = "0193f000-0000-7000-8000-000000000001";
    const f = parseReportFilters({ report: "sales-lines", period: "last-month", shop }, TODAY);
    const lines = describeFilters(f, { shops: [{ value: shop, label: "Ruwan Stores" }], suppliers: [], products: [], categories: [], expenseCategories: [] }, (d) => d);
    assert.deepEqual(lines, ["Period: Last month (2026-11-01 – 2026-11-30)", "Shop: Ruwan Stores"]);
    const stock = parseReportFilters({ report: "stock-low" }, TODAY);
    assert.deepEqual(describeFilters(stock, { shops: [], suppliers: [], products: [], categories: [], expenseCategories: [] }, (d) => d), ["Position: as of now"]);
  });

  it("maps Stage 9 report links to the new viewer", () => {
    assert.equal(legacyReportHref({ report: "statement", shop: "abc", from: "2026-12-01" }), "/reports/view?report=shop-statement&from=2026-12-01&shop=abc");
    assert.equal(legacyReportHref({ report: "gross-profit", group: "shop" }), "/reports/view?report=profit-by-shop");
    assert.equal(legacyReportHref({ from: "2026-12-01" }), null);
    assert.equal(legacyReportHref({ report: "sales-trend" }), null); // already a new kind: the dashboard ignores it
    assert.equal(periodQuery({ preset: "custom", from: "2026-12-01", to: "2026-12-05" }), "period=custom&from=2026-12-01&to=2026-12-05");
    assert.equal(periodQuery({ preset: "this-year", from: "2026-01-01", to: TODAY }), "period=this-year");
    assert.ok(reportDef("profit-by-batch")?.internal);
  });
});

describe("decimal-safe sums", () => {
  it("adds money exactly (no floating point drift)", () => {
    assert.equal(sum(["0.10", "0.20"]), "0.30");
    assert.equal(sum(Array.from({ length: 1000 }, () => "0.01")), "10.00");
    assert.equal(sum(["1000000000000.01", "0.99"]), "1000000000001.00");
    assert.equal(sum(["-5.25", "2.00", null, undefined, ""]), "-3.25");
    assert.equal(sum(["1.5", "2.125"], 3), "3.625");
    assert.equal(sum([]), "0.00");
  });
});

describe("CSV export", () => {
  const table: ReportTable = {
    title: "Sales detail",
    description: "Valid invoices only.",
    columns: [
      { key: "name", label: "Product" },
      { key: "note", label: "Note" },
      { key: "qty", label: "Qty", align: "right" },
      { key: "total", label: "Total", align: "right" },
    ],
    rows: [
      { name: { text: "Rice, red" }, note: { text: 'He said "ok"' }, qty: { text: "2.500", kind: "qty" }, total: { text: "1250.50", kind: "money" } },
      { name: { text: "සහල්" }, note: { text: "=HYPERLINK(\"x\")" }, qty: { text: "1", kind: "qty" }, total: { text: "-10.00", kind: "signed" } },
    ],
    totals: { name: { text: "Total" }, total: { text: "1240.50", kind: "money" } },
    summary: [{ label: "Net", value: "1240.50" }],
    empty: "",
  };

  it("quotes, escapes and guards against formulas", () => {
    assert.equal(csvField("plain"), "plain");
    assert.equal(csvField("a,b"), '"a,b"');
    assert.equal(csvField('a"b'), '"a""b"');
    assert.equal(csvField("a\nb"), '"a\nb"');
    assert.equal(csvText("=1+1"), "'=1+1");
    assert.equal(csvText("@cmd"), "'@cmd");
    assert.equal(csvText("Rice"), "Rice");
  });

  it("writes a BOM, the heading, rows, totals and summary with CRLF", () => {
    const csv = buildCsv(table, ["My Business", "Period: Dec 2026"]);
    assert.ok(csv.startsWith("\uFEFFSales detail\r\nMy Business\r\nPeriod: Dec 2026\r\nValid invoices only.\r\n\r\nProduct,Note,Qty,Total\r\n"));
    assert.ok(csv.includes('"Rice, red","He said ""ok""",2.500,1250.50\r\n'));
    assert.ok(csv.includes("සහල්,\"'=HYPERLINK(\"\"x\"\")\",1,-10.00\r\n")); // numbers keep their minus; text formulas are disarmed
    assert.ok(csv.includes("Total,,,1240.50\r\n"));
    assert.ok(csv.endsWith("\r\nNet,1240.50\r\n"));
  });

  it("safe file names", () => {
    assert.equal(csvFileName("Sales detail (invoice lines)", "2026-12-01", "2026-12-23"), "sales-detail-invoice-lines_2026-12-01_2026-12-23.csv");
  });
});
