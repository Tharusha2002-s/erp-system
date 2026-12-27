import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { type OpenItem, adjustmentClass, allocateOldestFirst, balanceBefore, buildStatement, paymentStatusOf, profitAndLoss, sortItems } from "../../lib/finance/rules";
import { type PayableItem, validateCashEntry, validateExpense, validateOpeningBalance, validatePayment, validateShopAdjustment } from "../../lib/finance/validation";
import { parseFixed } from "../../lib/fixed-decimal";

const REQUEST = "0190a000-0000-7000-8000-00000000f001";
const SHOP = "0190a000-0000-7000-8000-00000000a001";
const CATEGORY = "0190a000-0000-7000-8000-00000000c001";
const TODAY = "2026-12-23";
const m = (s: string) => parseFixed(s, 2)!;

const item = (number: string, day: string, outstanding: string, kind: OpenItem["kind"] = "invoice"): OpenItem => ({
  kind,
  id: `id-${number}`,
  number,
  day,
  createdAt: `${day}T08:00:00.000Z`,
  amount: outstanding,
  outstanding,
});

function form(fields: Record<string, string>) {
  const data = new FormData();
  for (const [k, v] of Object.entries(fields)) data.set(k, v);
  return data;
}

describe("payment status", () => {
  it("unpaid, partially paid and paid from paid + adjusted against the amount", () => {
    assert.equal(paymentStatusOf(m("10000"), m("0"), m("0")), "UNPAID");
    assert.equal(paymentStatusOf(m("10000"), m("4000"), m("0")), "PARTIALLY_PAID");
    assert.equal(paymentStatusOf(m("10000"), m("7000"), m("3000")), "PAID");
    assert.equal(paymentStatusOf(m("10000"), m("9000"), m("1000.00")), "PAID");
  });
});

describe("reductions are applied oldest first", () => {
  const items = [item("INV-2", "2026-12-10", "2000"), item("INV-1", "2026-12-01", "1500"), item("SBA-1", "2026-12-05", "500", "increase")];
  it("orders by date, then creation time", () => {
    assert.deepEqual(
      sortItems(items).map((i) => i.number),
      ["INV-1", "SBA-1", "INV-2"],
    );
  });
  it("splits across items until used up", () => {
    assert.deepEqual(
      allocateOldestFirst(items, "1800.00")!.map((a) => [a.number, a.amount]),
      [
        ["INV-1", "1500.00"],
        ["SBA-1", "300.00"],
      ],
    );
  });
  it("refuses more than is outstanding", () => {
    assert.equal(allocateOldestFirst(items, "4000.01"), null);
    assert.equal(allocateOldestFirst(items, "4000.00")!.length, 3);
  });
});

describe("previous balance on an invoice", () => {
  const items = [item("INV-2", "2026-12-10", "2000.00"), item("INV-1", "2026-12-01", "1500.00"), item("SBA-1", "2026-12-05", "500.50", "increase")];
  const invoice = (number: string, day: string) => ({ number, day, createdAt: `${day}T08:00:00.000Z` });
  it("adds what is still owed on items before the invoice (invoices and balance increases)", () => {
    assert.equal(balanceBefore(items, invoice("INV-3", "2026-12-20")), "4000.50");
    assert.equal(balanceBefore(items, invoice("INV-2", "2026-12-10")), "2000.50"); // the invoice itself doesn't count
    assert.equal(balanceBefore(items, invoice("INV-1", "2026-12-01")), "0.00"); // nothing before the first invoice
  });
  it("ignores later items, and orders same-day items by creation time", () => {
    assert.equal(balanceBefore(items, invoice("INV-0", "2026-11-30")), "0.00");
    const sameDay = [{ ...item("INV-5", "2026-12-12", "700.00"), createdAt: "2026-12-12T05:00:00.000Z" }, { ...item("INV-6", "2026-12-12", "300.00"), createdAt: "2026-12-12T09:00:00.000Z" }];
    assert.equal(balanceBefore(sameDay, { number: "INV-7", day: "2026-12-12", createdAt: "2026-12-12T07:00:00.000Z" }), "700.00");
  });
  it("is zero for a shop that owes nothing", () => {
    assert.equal(balanceBefore([], invoice("INV-1", "2026-12-01")), "0.00");
  });
});

describe("account statement", () => {
  const events = [
    { day: "2026-11-20", at: "1", kind: "INVOICE" as const, reference: "INV-0", description: "", href: null, change: "1000.00" },
    { day: "2026-12-01", at: "2", kind: "INVOICE" as const, reference: "INV-1", description: "", href: null, change: "10000.00" },
    { day: "2026-12-05", at: "3", kind: "PAYMENT" as const, reference: "RCPT-1", description: "", href: null, change: "-4000.00" },
    { day: "2026-12-10", at: "4", kind: "REDUCTION" as const, reference: "SBA-1", description: "", href: null, change: "-1000.00" },
    { day: "2026-12-11", at: "5", kind: "INCREASE" as const, reference: "SBA-2", description: "", href: null, change: "500.00" },
  ];
  it("opening, running and closing balances", () => {
    const st = buildStatement(events, "2026-12-01", "2026-12-31");
    assert.equal(st.opening, "1000.00");
    assert.deepEqual(
      st.lines.map((l) => [l.reference, l.debit, l.credit, l.balance]),
      [
        ["INV-1", "10000.00", null, "11000.00"],
        ["RCPT-1", null, "4000.00", "7000.00"],
        ["SBA-1", null, "1000.00", "6000.00"],
        ["SBA-2", "500.00", null, "6500.00"],
      ],
    );
    assert.equal(st.closing, "6500.00");
    assert.equal(st.debits, "10500.00");
    assert.equal(st.credits, "5000.00");
  });
});

describe("profit and loss", () => {
  it("gross = sales - batch cost; net = gross - discounts - bad debts - expenses", () => {
    assert.deepEqual(profitAndLoss({ sales: "5918.33", cogs: "4401.25", discounts: "100", badDebts: "50", expenses: "1200" }), {
      grossProfit: "1517.08",
      netProfit: "167.08",
      netSales: "5818.33",
    });
    assert.equal(profitAndLoss({ sales: "0", cogs: "0", discounts: "0", badDebts: "0", expenses: "500" }).netProfit, "-500.00");
  });
  it("classifies adjustments; a reversal takes its original's class", () => {
    assert.equal(adjustmentClass("DISCOUNT"), "DISCOUNT");
    assert.equal(adjustmentClass("BAD_DEBT_WRITE_OFF"), "BAD_DEBT");
    assert.equal(adjustmentClass("CORRECTION"), "CORRECTION");
    assert.equal(adjustmentClass("OTHER"), "CORRECTION");
    assert.equal(adjustmentClass("REVERSAL", "DISCOUNT"), "DISCOUNT");
  });
  it("an opening balance (T124) is never profit, nor a correction; nor is its reversal", () => {
    assert.equal(adjustmentClass("OPENING_BALANCE"), "OPENING");
    assert.equal(adjustmentClass("REVERSAL", "OPENING_BALANCE"), "OPENING");
  });
});

describe("payment validation", () => {
  const items = new Map<string, PayableItem>([
    ["invoice:a", { key: "invoice:a", number: "INV-1", day: "2026-12-01", outstanding: "10000.00" }],
    ["invoice:b", { key: "invoice:b", number: "INV-2", day: "2026-12-10", outstanding: "2500.00" }],
  ]);
  const pay = (fields: Record<string, string>, allocations: { key: string; amount: string }[]) =>
    validatePayment(form({ requestId: REQUEST, shopId: SHOP, date: TODAY, method: "CASH", amount: "0", allocations: JSON.stringify(allocations), ...fields }), {
      today: TODAY,
      partyField: "shopId",
      party: { isActive: true },
      items,
      itemNoun: "invoice",
    });

  it("a partial payment and one payment over two invoices", () => {
    const partial = pay({ amount: "4000" }, [{ key: "invoice:a", amount: "4000" }]);
    assert.ok(partial.ok);
    assert.deepEqual(partial.value.allocations, [{ key: "invoice:a", amount: "4000.00" }]);
    const both = pay({ amount: "12500", method: "BANK_TRANSFER", reference: "TRX-9" }, [
      { key: "invoice:a", amount: "10000" },
      { key: "invoice:b", amount: "2500" },
    ]);
    assert.ok(both.ok);
    assert.equal(both.value.reference, "TRX-9");
  });
  it("refuses overpayment, mismatched totals, unknown items and early dates", () => {
    const over = pay({ amount: "10000.01" }, [{ key: "invoice:a", amount: "10000.01" }]);
    assert.ok(!over.ok);
    assert.match(over.errors["allocations.0"][0], /only Rs. 10000.00 outstanding/);
    const mismatch = pay({ amount: "5000" }, [{ key: "invoice:a", amount: "4000" }]);
    assert.ok(!mismatch.ok);
    assert.match(mismatch.errors.allocations[0], /must add up/);
    const unknown = pay({ amount: "10" }, [{ key: "invoice:z", amount: "10" }]);
    assert.ok(!unknown.ok);
    assert.match(unknown.errors["allocations.0"][0], /isn't open/);
    const early = pay({ amount: "10", date: "2026-12-05" }, [{ key: "invoice:b", amount: "10" }]);
    assert.ok(!early.ok);
    assert.match(early.errors.date[0], /INV-2 is dated 2026-12-10/);
    const none = pay({ amount: "10" }, []);
    assert.ok(!none.ok);
    assert.match(none.errors.allocations[0], /at least one invoice/);
    const future = pay({ amount: "10", date: "2026-12-24" }, [{ key: "invoice:a", amount: "10" }]);
    assert.ok(!future.ok);
    assert.match(future.errors.date[0], /future/);
  });
});

describe("shop balance adjustment validation", () => {
  const adjust = (fields: Record<string, string>, balance = "5000.00") =>
    validateShopAdjustment(form({ requestId: REQUEST, shopId: SHOP, direction: "REDUCTION", type: "DISCOUNT", amount: "1000", date: TODAY, reason: "Agreed discount", ...fields }), {
      today: TODAY,
      shop: { isActive: true },
      balance,
    });
  it("reduction 5,000 - 1,000 = 4,000; increase 5,000 + 500 = 5,500", () => {
    const r = adjust({});
    assert.ok(r.ok);
    assert.equal(r.value.balanceBefore, "5000.00");
    assert.equal(r.value.balanceAfter, "4000.00");
    const i = adjust({ direction: "INCREASE", type: "CORRECTION", amount: "500" });
    assert.ok(i.ok);
    assert.equal(i.value.balanceAfter, "5500.00");
  });
  it("a reduction can't make the balance negative; discounts and write-offs only reduce", () => {
    const tooMuch = adjust({ amount: "5000.01" });
    assert.ok(!tooMuch.ok);
    assert.match(tooMuch.errors.amount[0], /below zero/);
    assert.ok(adjust({ amount: "5000" }).ok);
    const upDiscount = adjust({ direction: "INCREASE", type: "DISCOUNT" });
    assert.ok(!upDiscount.ok);
    assert.match(upDiscount.errors.type[0], /correction or another/);
    assert.ok(!adjust({ type: "REVERSAL" }).ok);
  });
  it("requires a reason, a valid date and an amount", () => {
    const r = adjust({ reason: "x", amount: "0", date: "2027-01-01" });
    assert.ok(!r.ok);
    assert.ok(r.errors.reason && r.errors.amount && r.errors.date);
  });
});

describe("expense and cashbook validation", () => {
  it("expense needs an active category, amount, description and method", () => {
    const ok = validateExpense(form({ requestId: REQUEST, categoryId: CATEGORY, date: TODAY, amount: "1250.50", method: "CASH", description: "Lorry fuel", payee: "Ceypetco" }), {
      today: TODAY,
      activeCategories: new Set([CATEGORY]),
    });
    assert.ok(ok.ok);
    assert.equal(ok.value.amount, "1250.50");
    const bad = validateExpense(form({ requestId: REQUEST, categoryId: SHOP, date: TODAY, amount: "-5", method: "GOLD", description: "" }), { today: TODAY, activeCategories: new Set([CATEGORY]) });
    assert.ok(!bad.ok);
    assert.ok(bad.errors.categoryId && bad.errors.amount && bad.errors.method && bad.errors.description);
  });
  it("manual cashbook entries are opening balance, owner contribution or drawing only", () => {
    assert.ok(validateCashEntry(form({ requestId: REQUEST, type: "OPENING_BALANCE", date: TODAY, amount: "50000", method: "CASH", description: "Cash in hand" }), { today: TODAY }).ok);
    assert.ok(!validateCashEntry(form({ requestId: REQUEST, type: "CUSTOMER_PAYMENT", date: TODAY, amount: "1", method: "CASH", description: "Sneaky" }), { today: TODAY }).ok);
  });
});

describe("opening balance validation (T124)", () => {
  const ok = (fields: Record<string, string>, required = false) => {
    const r = validateOpeningBalance(form({ requestId: REQUEST, ...fields }), { required });
    assert.ok(r.ok, JSON.stringify(!r.ok && r.errors));
    return r.value;
  };
  const errors = (fields: Record<string, string>, required = false) => {
    const r = validateOpeningBalance(form({ requestId: REQUEST, ...fields }), { required });
    assert.ok(!r.ok);
    return r.errors;
  };
  it("is optional on the create forms: empty or zero means no opening balance", () => {
    assert.equal(ok({}).amount, null);
    assert.equal(ok({ openingBalance: "" }).amount, null);
    assert.equal(ok({ openingBalance: "0" }).amount, null);
    assert.equal(ok({ openingBalance: "0.00" }).amount, null);
  });
  it("keeps the exact amount to the cent; thousands separators are accepted", () => {
    assert.deepEqual(ok({ openingBalance: "25000", openingNote: "  Old credit book  " }), { amount: "25000.00", note: "Old credit book", requestId: REQUEST });
    assert.equal(ok({ openingBalance: "40,000.50" }).amount, "40000.50");
    assert.equal(ok({ openingBalance: "0.01" }).amount, "0.01");
  });
  it("refuses negatives, letters, more than 2 decimals and huge amounts", () => {
    assert.ok(errors({ openingBalance: "-100" }).openingBalance);
    assert.ok(errors({ openingBalance: "abc" }).openingBalance);
    assert.ok(errors({ openingBalance: "10.555" }).openingBalance);
    assert.ok(errors({ openingBalance: "1e5" }).openingBalance);
    assert.ok(errors({ openingBalance: "9999999999999" }).openingBalance);
  });
  it("is required (> 0) when added later on the shop or supplier page", () => {
    assert.ok(errors({ openingBalance: "" }, true).openingBalance);
    assert.ok(errors({ openingBalance: "0" }, true).openingBalance);
    assert.equal(ok({ openingBalance: "1500" }, true).amount, "1500.00");
  });
  it("needs the form's request id only when there is an amount to save", () => {
    assert.ok(validateOpeningBalance(form({}), { required: false }).ok);
    const r = validateOpeningBalance(form({ openingBalance: "100" }), { required: false });
    assert.ok(!r.ok && r.errors.form);
    assert.ok(errors({ openingBalance: "100", openingNote: "x".repeat(501) }).openingNote);
  });
});
