import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Cell, ReportTable } from "../../lib/finance/reports";
import { documentCards, prefersLandscape } from "../../lib/reports/document";

const fmt = (cell: Cell) => `${cell.kind}:${cell.text}`;
const col = (key: string, label: string) => ({ key, label });

describe("A4 report summary cards", () => {
  it("uses the report's own numeric totals, in column order", () => {
    const report: ReportTable = {
      title: "t",
      description: "d",
      columns: [col("shop", "Shop"), col("count", "Invoices"), col("sales", "Sales"), col("paid", "Paid")],
      rows: [],
      totals: { shop: { text: "Total" }, count: { text: "3" }, sales: { text: "1500.00", kind: "money" }, paid: { text: "-20.00", kind: "money" } },
      empty: "",
    };
    assert.deepEqual(documentCards(report, 3, fmt), [
      { label: "Total sales", value: "money:1500.00" },
      { label: "Total paid", value: "money:-20.00", negative: true },
      { label: "Records", value: "3" },
    ]);
  });

  it("keeps the emphasised totals when there are more than four", () => {
    const keys = ["a", "b", "c", "d", "e", "f"];
    const report: ReportTable = {
      title: "t",
      description: "d",
      columns: keys.map((k) => col(k, k.toUpperCase())),
      rows: [],
      totals: Object.fromEntries(keys.map((k) => [k, { text: "1.00", kind: "money", ...(k === "f" ? { tone: "strong" } : {}) } as Cell])),
      empty: "",
    };
    assert.deepEqual(
      documentCards(report, 0, fmt).map((c) => c.label),
      ["Total a", "Total b", "Total c", "Total f"],
    );
  });

  it("falls back to the summary lines (strong first) and never invents figures", () => {
    const report: ReportTable = {
      title: "t",
      description: "d",
      columns: [],
      rows: [],
      summary: [
        { label: "Sales", value: "100.00" },
        { label: "Net profit", value: "-5.00", strong: true },
      ],
      empty: "",
    };
    assert.deepEqual(documentCards(report, 0, fmt), [
      { label: "Net profit", value: "money:-5.00", negative: true },
      { label: "Sales", value: "money:100.00" },
    ]);
  });

  it("prints wide tables landscape", () => {
    const base = { title: "t", description: "d", rows: [], empty: "" };
    assert.equal(prefersLandscape({ ...base, columns: Array.from({ length: 7 }, (_, i) => col(`c${i}`, "x")) }), false);
    assert.equal(prefersLandscape({ ...base, columns: Array.from({ length: 8 }, (_, i) => col(`c${i}`, "x")) }), true);
  });
});
