import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { type BalanceEntryInput, type HistoryRow, isNegative, signedAmount, summarize, withRunningBalance } from "../../lib/business-balance/rules";
import { validateBalanceEntry } from "../../lib/business-balance/validation";
import { toPlainString } from "../../lib/fixed-decimal";

const NONE = { supplierPayments: "0.00", expenses: "0.00" };
const entry = (source: BalanceEntryInput["source"], direction: BalanceEntryInput["direction"], amount: string): BalanceEntryInput => ({ source, direction, amount });

describe("business balance (T129)", () => {
  it("the owner's example: sales never move it on their own; only the entries chosen do", () => {
    // Opening 100,000; Rs. 50,000 of sales; nothing moved yet.
    let entries = [entry("OPENING", "ADD", "100000.00")];
    let s = summarize(entries, NONE, "50000.00");
    assert.equal(s.current, "100000.00");
    assert.equal(s.salesMoved, "0.00");
    assert.equal(s.salesNotMoved, "50000.00");
    // Add, Sales revenue, 30,000.
    entries = [...entries, entry("SALES_REVENUE", "ADD", "30000.00")];
    s = summarize(entries, NONE, "50000.00");
    assert.equal(s.current, "130000.00");
    assert.equal(s.totalSales, "50000.00"); // sales revenue itself is unchanged
    assert.equal(s.salesMoved, "30000.00");
    assert.equal(s.salesNotMoved, "20000.00");
    // Add, Cash, 10,000.
    entries = [...entries, entry("CASH", "ADD", "10000.00")];
    s = summarize(entries, NONE, "50000.00");
    assert.equal(s.current, "140000.00");
    assert.equal(s.cashMoved, "10000.00");
  });

  it("deducts, reversals and money paid out (supplier payments and expenses) lower it", () => {
    const entries = [
      entry("OPENING", "ADD", "643450.21"),
      entry("SALES_REVENUE", "ADD", "20000.00"),
      entry("SALES_REVENUE", "DEDUCT", "5000.00"), // deduct sales revenue
      entry("CASH", "ADD", "1000.00"),
      entry("CASH", "DEDUCT", "1000.00"), // a reversal of the cash entry
    ];
    const s = summarize(entries, { supplierPayments: "12000.50", expenses: "450.25" }, "24350.00");
    assert.equal(s.opening, "643450.21");
    assert.equal(s.salesMoved, "15000.00");
    assert.equal(s.cashMoved, "0.00");
    assert.equal(s.current, "645999.46"); // 643,450.21 + 15,000 + 0 − 12,000.50 − 450.25
    assert.equal(s.salesNotMoved, "9350.00");
  });

  it("no opening and nothing else: zero; it may go below zero, shown as negative", () => {
    assert.equal(summarize([], NONE, "0").current, "0.00");
    const s = summarize([entry("CASH", "DEDUCT", "250.00")], NONE, "0");
    assert.equal(s.current, "-250.00");
    assert.equal(isNegative(s.current), true);
    assert.equal(isNegative("0.00"), false);
    // A reversed opening (add then deduct) leaves no opening in force.
    assert.equal(summarize([entry("OPENING", "ADD", "500.00"), entry("OPENING", "DEDUCT", "500.00")], NONE, "0").opening, "0.00");
  });

  it("signs an entry by its direction, exactly", () => {
    assert.equal(toPlainString(signedAmount("ADD", "0.10")), "0.10");
    assert.equal(toPlainString(signedAmount("DEDUCT", "0.10")), "-0.10");
  });

  it("history: oldest first for the running balance, newest first for display", () => {
    const row = (key: string, day: string, at: string, change: string): HistoryRow => ({ key, kind: "CASH", day, at, number: key, description: "", change, href: null });
    const out = withRunningBalance([row("c", "2026-12-28", "2026-12-28T10:00:00Z", "-100.00"), row("a", "2026-12-27", "2026-12-27T09:00:00Z", "1000.00"), row("b", "2026-12-28", "2026-12-28T08:00:00Z", "50.00")]);
    assert.deepEqual(
      out.map((r) => [r.key, r.balance]),
      [
        ["c", "950.00"],
        ["b", "1050.00"],
        ["a", "1000.00"],
      ],
    );
  });
});

describe("business balance entry form (T129)", () => {
  const TODAY = "2026-12-28";
  const form = (fields: Record<string, string>) => {
    const data = new FormData();
    for (const [key, value] of Object.entries({ requestId: "0193f5a0-1234-7abc-8def-0123456789ab", date: TODAY, amount: "1,25,000.50", description: "Moved from sales", ...fields })) data.set(key, value);
    return data;
  };

  it("an entry needs Add or Deduct and Cash or Sales revenue; amounts keep 2 decimals and accept separators", () => {
    const ok = validateBalanceEntry(form({ direction: "ADD", source: "SALES_REVENUE" }), { today: TODAY, opening: false });
    assert.ok(ok.ok);
    if (ok.ok) {
      assert.equal(ok.value.amount, "125000.50");
      assert.equal(ok.value.source, "SALES_REVENUE");
      assert.equal(ok.value.direction, "ADD");
      assert.equal(ok.value.reference, null);
    }
    const bad = validateBalanceEntry(form({ direction: "SIDEWAYS", source: "OPENING", amount: "0", description: "x", date: "2027-01-01" }), { today: TODAY, opening: false });
    assert.ok(!bad.ok);
    if (!bad.ok) assert.deepEqual(Object.keys(bad.errors).sort(), ["amount", "date", "description", "direction", "source"]);
  });

  it("the opening form is always an Add of the opening; no limits on the amount beyond the column", () => {
    const ok = validateBalanceEntry(form({ amount: "643450.21", source: "CASH", direction: "DEDUCT" }), { today: TODAY, opening: true });
    assert.ok(ok.ok);
    if (ok.ok) {
      assert.equal(ok.value.source, "OPENING");
      assert.equal(ok.value.direction, "ADD");
    }
    const huge = validateBalanceEntry(form({ amount: "1000000000000.00" }), { today: TODAY, opening: true });
    assert.ok(!huge.ok);
  });

  it("refuses an expired form (no request id)", () => {
    const data = form({ direction: "ADD", source: "CASH" });
    data.set("requestId", "nope");
    const result = validateBalanceEntry(data, { today: TODAY, opening: false });
    assert.ok(!result.ok);
    if (!result.ok) assert.ok(result.errors.form);
  });
});
