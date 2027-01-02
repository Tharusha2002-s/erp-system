import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  type CustomerLine,
  allocationFigures,
  availableForEdit,
  customerInvoiceRows,
  deliveryEditBlock,
  deliveryTotals,
  deliveryVoidBlock,
  heldByBatch,
  paymentExcess,
  paymentReductionPlan,
  sameInvoiceContent,
  invoiceDisplayName,
  marginPercent,
  priceWarnings,
} from "../../lib/deliveries/rules";
import { type DeliveryBatchInfo, validateCompletion, validateDelivery } from "../../lib/deliveries/validation";
import { parseFixed, parseSignedFixed, rescale, toPlainString as s } from "../../lib/fixed-decimal";

const REQUEST = "0190a000-0000-7000-8000-00000000d001";
const SHOP = "0190a000-0000-7000-8000-00000000a001";
const B1 = "0190a000-0000-7000-8000-00000000b001";
const B2 = "0190a000-0000-7000-8000-00000000b002";
const B3 = "0190a000-0000-7000-8000-00000000b003";
const SOAP = "0190a000-0000-7000-8000-00000000c001";
const RICE = "0190a000-0000-7000-8000-00000000c002";
const TODAY = "2026-12-23";

const batch = (id: string, overrides: Partial<DeliveryBatchInfo> = {}): DeliveryBatchInfo => ({
  id,
  number: `B-${id.slice(-4)}`,
  productId: SOAP,
  status: "ACTIVE",
  available: "50.000",
  unitCost: "100.0000",
  recommendedPrice: "140.00",
  receivedDay: "2026-12-20",
  product: { nameEn: "Sunlight Soap", isActive: true, allowsDecimal: false },
  ...overrides,
});

const BATCHES = new Map([
  [B1, batch(B1)],
  [B2, batch(B2, { available: "30.000", unitCost: "120.0000" })],
  [B3, batch(B3, { productId: RICE, available: "12.500", unitCost: "180.5000", product: { nameEn: "Rice", isActive: true, allowsDecimal: true } })],
]);

function deliver(lines: unknown[], fields: Record<string, string> = {}, context: Partial<Parameters<typeof validateDelivery>[1]> = {}) {
  const data = new FormData();
  const all = { requestId: REQUEST, shopId: SHOP, deliveryDate: TODAY, lines: JSON.stringify(lines), amountReceived: "0", paymentMethod: "CASH", ...fields };
  for (const [k, v] of Object.entries(all)) data.set(k, v);
  return validateDelivery(data, { today: TODAY, shop: { isActive: true }, batches: BATCHES, ...context });
}

const line = (batchId: string, quantity: string, distributorPrice = "150", retailPrice = "175") => ({ batchId, quantity, distributorPrice, retailPrice });

describe("rounding matches PostgreSQL round() for negative values too", () => {
  it("rounds half away from zero", () => {
    assert.equal(s(rescale(parseSignedFixed("-1.235", 3)!, 2)), "-1.24");
    assert.equal(s(rescale(parseSignedFixed("1.235", 3)!, 2)), "1.24");
    assert.equal(s(rescale(parseSignedFixed("-1.234", 3)!, 2)), "-1.23");
  });
  it("parses signed database values", () => {
    assert.deepEqual(parseSignedFixed("-12.50", 2), { units: -1250n, scale: 2 });
    assert.equal(parseSignedFixed("--1", 2), null);
  });
});

describe("batch allocation figures (each batch on its own buying price)", () => {
  it("line total, cost, profit and shop margin per allocation", () => {
    const f = allocationFigures({ quantity: "10", distributorPrice: "150", retailPrice: "175", unitCost: "100" })!;
    assert.equal(s(f.total), "1500.00");
    assert.equal(s(f.cost), "1000.00");
    assert.equal(s(f.profit), "500.00");
    assert.equal(s(f.shopProfit), "250.00");
  });

  it("two batches of one product keep separate costs; no average cost", () => {
    const a = allocationFigures({ quantity: "10", distributorPrice: "150", retailPrice: "175", unitCost: "100" })!;
    const b = allocationFigures({ quantity: "10", distributorPrice: "150", retailPrice: "175", unitCost: "120" })!;
    assert.equal(s(b.profit), "300.00");
    const t = deliveryTotals([a, b]);
    assert.equal(s(t.total), "3000.00");
    assert.equal(s(t.cost), "2200.00"); // 1000 + 1200, not 20 x average
    assert.equal(s(t.profit), "800.00");
    assert.equal(s(t.quantity), "20.000");
  });

  it("decimal quantities and 4-decimal costs round exactly like the database CHECKs", () => {
    const f = allocationFigures({ quantity: "2.5", distributorPrice: "333.33", retailPrice: "360", unitCost: "180.5" })!;
    assert.equal(s(f.total), "833.33"); // 833.325 -> half up
    assert.equal(s(f.cost), "451.25");
    assert.equal(s(f.profit), "382.08");
    assert.equal(s(f.shopProfit), "66.68"); // 2.5 x 26.67 = 66.675
    const g = allocationFigures({ quantity: "3", distributorPrice: "10", retailPrice: "10", unitCost: "208.3333" })!;
    assert.equal(s(g.cost), "625.00"); // 624.9999
  });

  it("selling below cost or retail below the selling price gives negative figures, rounded like PostgreSQL", () => {
    const f = allocationFigures({ quantity: "0.005", distributorPrice: "100", retailPrice: "99", unitCost: "1" })!;
    assert.equal(s(f.shopProfit), "-0.01"); // 0.005 x -1 = -0.005 -> -0.01
    const loss = allocationFigures({ quantity: "2", distributorPrice: "90", retailPrice: "100", unitCost: "100" })!;
    assert.equal(s(loss.profit), "-20.00");
  });

  it("missing or invalid inputs give no figures", () => {
    assert.equal(allocationFigures({ quantity: "", distributorPrice: "1", retailPrice: "1", unitCost: "1" }), null);
    assert.equal(allocationFigures({ quantity: "0", distributorPrice: "1", retailPrice: "1", unitCost: "1" }), null);
    assert.equal(allocationFigures({ quantity: "1", distributorPrice: "1.234", retailPrice: "1", unitCost: "1" }), null);
  });

  it("margin percentage", () => {
    assert.equal(marginPercent(parseFixed("500", 2)!, parseFixed("1500", 2)!), 33.3);
    assert.equal(marginPercent(parseFixed("350", 2)!, parseFixed("1550", 2)!), 22.6); // 22.58 rounds up
    assert.equal(marginPercent(parseSignedFixed("-20", 2)!, parseFixed("180", 2)!), -11.1);
    assert.equal(marginPercent(parseFixed("0", 2)!, parseFixed("0", 2)!), null);
  });
});

describe("price warnings (the SRS sets no hard limit)", () => {
  const p = (distributorPrice: string, retailPrice: string) => priceWarnings({ distributorPrice, retailPrice, unitCost: "100.0000" });
  it("warns below cost and when the shop's retail is below our price (no recommended selling price any more)", () => {
    assert.deepEqual(p("90", "120"), ["BELOW_COST"]);
    assert.deepEqual(p("130", "150"), []);
    assert.deepEqual(p("150", "140"), ["RETAIL_BELOW_DISTRIBUTOR"]);
    assert.deepEqual(p("150", "175"), []);
  });
});

describe("Sinhala display name (Appendix D)", () => {
  it("uses the Sinhala name when present, else English", () => {
    assert.equal(invoiceDisplayName("සබන්", "Soap"), "සබන්");
    assert.equal(invoiceDisplayName(null, "Cooking Oil"), "Cooking Oil");
    assert.equal(invoiceDisplayName("   ", "Cooking Oil"), "Cooking Oil");
  });
});

describe("customer invoice rows", () => {
  const cl = (productId: string, quantity: string, distributorPrice: string, lineTotal: string, shopProfit: string, retailPrice = "175.00"): CustomerLine => ({
    productId,
    displayName: "සබන්",
    nameEn: "Soap",
    unit: "Piece",
    unitSymbol: "pcs",
    quantity,
    distributorPrice,
    retailPrice,
    lineTotal,
    shopProfit,
  });
  it("merges batches of the same product at the same prices (batches are internal)", () => {
    const rows = customerInvoiceRows([cl(SOAP, "10.000", "150.00", "1500.00", "250.00"), cl(SOAP, "10.000", "150.00", "1500.00", "250.00")]);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].quantity, "20.000");
    assert.equal(rows[0].lineTotal, "3000.00");
    assert.equal(rows[0].shopProfit, "500.00");
    assert.equal(rows[0].shopProfitPerUnit, "25.00");
  });
  it("keeps different selling prices as separate rows, in order", () => {
    const rows = customerInvoiceRows([cl(SOAP, "10.000", "150.00", "1500.00", "250.00"), cl(RICE, "1.000", "200.00", "200.00", "-25.00"), cl(SOAP, "5.000", "155.00", "775.00", "100.00")]);
    assert.deepEqual(
      rows.map((r) => [r.productId, r.quantity, r.distributorPrice]),
      [
        [SOAP, "10.000", "150.00"],
        [RICE, "1.000", "200.00"],
        [SOAP, "5.000", "155.00"],
      ],
    );
  });
  it("customer rows carry no cost fields", () => {
    const [row] = customerInvoiceRows([cl(SOAP, "1.000", "150.00", "150.00", "25.00")]);
    assert.deepEqual(Object.keys(row).sort(), ["batches", "displayName", "distributorPrice", "lineTotal", "nameEn", "productId", "quantity", "retailPrice", "shopProfit", "shopProfitPerUnit", "unit", "unitSymbol"]);
  });
  it("merged customer rows list each batch number once (T134)", () => {
    const rows = customerInvoiceRows([
      { ...cl(SOAP, "1.000", "150.00", "150.00", "25.00"), batch: "B-2026-000001" },
      { ...cl(SOAP, "2.000", "150.00", "300.00", "50.00"), batch: "B-2026-000002" },
      { ...cl(SOAP, "1.000", "150.00", "150.00", "25.00"), batch: "B-2026-000001" },
    ]);
    assert.equal(rows.length, 1);
    assert.deepEqual(rows[0].batches, ["B-2026-000001", "B-2026-000002"]);
    assert.equal(rows[0].quantity, "4.000");
  });
});

describe("delivery validation (server recomputes everything)", () => {
  it("accepts two batches of the same product with different selling prices", () => {
    const r = deliver([line(B1, "10", "150", "175"), line(B2, "10", "155", "180")], { amountReceived: "1000" });
    assert.ok(r.ok);
    assert.equal(r.value.lines.length, 2);
    assert.deepEqual(
      r.value.lines.map((l) => [l.unitCost, l.lineTotal, l.lineCost]),
      [
        ["100.0000", "1500.00", "1000.00"],
        ["120.0000", "1550.00", "1200.00"],
      ],
    );
    assert.equal(r.value.total, "3050.00");
    assert.equal(r.value.cogs, "2200.00");
    assert.equal(r.value.shopProfit, "500.00");
    // T134: collecting an order never takes money (it is received when the order is delivered).
    assert.equal("payment" in r.value, false);
  });

  it("ignores any totals the browser sends", () => {
    const r = deliver([{ ...line(B1, "2"), lineTotal: "1.00", unitCost: "0.01" }], { total: "1.00", cogs: "0" });
    assert.ok(r.ok);
    assert.equal(r.value.total, "300.00");
    assert.equal(r.value.lines[0].unitCost, "100.0000"); // from the batch, never the form
  });

  it("checks each batch's quantity on its own", () => {
    const r = deliver([line(B1, "50"), line(B2, "31")]);
    assert.ok(!r.ok);
    assert.equal(r.errors["lines.0.quantity"], undefined);
    assert.match(r.errors["lines.1.quantity"][0], /Only 30 available in batch/);
  });

  it("whole units, positive quantities and prices", () => {
    const r = deliver([line(B1, "1.5"), line(B2, "0"), line(B3, "1.25", "0", "")]);
    assert.ok(!r.ok);
    assert.match(r.errors["lines.0.quantity"][0], /whole numbers/);
    assert.match(r.errors["lines.1.quantity"][0], /greater than 0/);
    assert.equal(r.errors["lines.2.quantity"], undefined); // kg allows decimals
    assert.match(r.errors["lines.2.distributorPrice"][0], /more than 0/);
    assert.match(r.errors["lines.2.retailPrice"][0], /retail price/);
  });

  it("rejects unknown, duplicate, inactive and unreceived batches", () => {
    const pending = "0190a000-0000-7000-8000-00000000b009";
    const inactive = "0190a000-0000-7000-8000-00000000b010";
    const batches = new Map(BATCHES);
    batches.set(pending, batch(pending, { status: "PENDING_RECEIPT" }));
    batches.set(inactive, batch(inactive, { product: { nameEn: "Old Soap", isActive: false, allowsDecimal: false } }));
    const r = deliver([line("not-a-uuid", "1"), line(B1, "1"), line(B1, "2"), line(pending, "1"), line(inactive, "1")], {}, { batches });
    assert.ok(!r.ok);
    assert.match(r.errors["lines.0.batchId"][0], /Choose a batch/);
    assert.match(r.errors["lines.2.batchId"][0], /already on this order/);
    assert.match(r.errors["lines.3.batchId"][0], /no received stock/);
    assert.match(r.errors["lines.4.batchId"][0], /inactive/);
  });

  it("requires a shop, a valid date and at least one line", () => {
    assert.match((deliver([], { shopId: "" }) as { errors: Record<string, string[]> }).errors.shopId[0], /Choose the shop/);
    assert.match((deliver([line(B1, "1")], {}, { shop: { isActive: false } }) as { errors: Record<string, string[]> }).errors.shopId[0], /inactive/);
    assert.match((deliver([line(B1, "1")], {}, { shop: null }) as { errors: Record<string, string[]> }).errors.shopId[0], /valid shop/);
    assert.match((deliver([]) as { errors: Record<string, string[]> }).errors.lines[0], /at least one product/);
    // T133: a future delivery date is allowed; only a date outside 2000-2099 is refused.
    assert.equal((deliver([line(B1, "1")], { deliveryDate: "2026-12-24" }) as { errors?: Record<string, string[]> }).errors?.deliveryDate, undefined);
    assert.match((deliver([line(B1, "1")], { deliveryDate: "2100-01-01" }) as { errors: Record<string, string[]> }).errors.deliveryDate[0], /realistic date/);
    assert.match((deliver([line(B1, "1")], { deliveryDate: "2026-12-19" }) as { errors: Record<string, string[]> }).errors.deliveryDate[0], /was received on 2026-12-20/);
    assert.match((deliver([line(B1, "1")], { requestId: "x" }) as { errors: Record<string, string[]> }).errors.form[0], /expired/);
  });

  it("collecting an order ignores any payment fields (T134)", () => {
    const r = deliver([line(B1, "2")], { amountReceived: "999999", paymentMethod: "" });
    assert.ok(r.ok);
    assert.equal(r.value.total, "300.00");
  });
});

describe("completing an order's delivery (T134)", () => {
  function complete(fields: Record<string, string>, context: { orderDay?: string; previousOutstanding?: string; total?: string } = {}) {
    const data = new FormData();
    for (const [k, v] of Object.entries({ deliveredOn: TODAY, amountReceived: "0", paymentMethod: "CASH", ...fields })) data.set(k, v);
    return validateCompletion(data, { orderDay: "2026-12-20", previousOutstanding: "0.00", total: "1520.00", ...context });
  }
  it("full, part or no payment, never more than the shop owes with the order", () => {
    const none = complete({ amountReceived: "" });
    assert.ok(none.ok);
    assert.deepEqual(none.value, { deliveredOn: TODAY, amount: "0.00", method: null, reference: null });
    const part = complete({ amountReceived: "1000", paymentReference: "CHQ-1", paymentMethod: "CHEQUE" });
    assert.ok(part.ok);
    assert.deepEqual(part.value, { deliveredOn: TODAY, amount: "1000.00", method: "CHEQUE", reference: "CHQ-1" });
    assert.ok(complete({ amountReceived: "1520" }).ok);
    const over = complete({ amountReceived: "1520.01" });
    assert.ok(!over.ok);
    assert.match(over.errors.amountReceived[0], /more than the order total/);
    // With 5,000 owed before: up to 6,520 (this order, then the older items).
    assert.ok(complete({ amountReceived: "6520" }, { previousOutstanding: "5000.00" }).ok);
    const tooMuch = complete({ amountReceived: "6520.01" }, { previousOutstanding: "5000.00" });
    assert.ok(!tooMuch.ok);
    assert.match(tooMuch.errors.amountReceived[0], /more than the shop owes with this order/);
  });
  it("needs a method for money, a delivery date on or after the order date", () => {
    const noMethod = complete({ amountReceived: "10", paymentMethod: "" });
    assert.ok(!noMethod.ok);
    assert.match(noMethod.errors.paymentMethod[0], /how the shop paid/);
    const early = complete({ deliveredOn: "2026-12-19" });
    assert.ok(!early.ok);
    assert.match(early.errors.deliveredOn[0], /before the order date/);
    assert.ok(complete({ deliveredOn: "2026-12-20" }).ok);
    const bad = complete({ deliveredOn: "2100-01-01", amountReceived: "-1" });
    assert.ok(!bad.ok);
    assert.match(bad.errors.deliveredOn[0], /realistic date/);
    assert.match(bad.errors.amountReceived[0], /0 or more/);
  });
});

describe("void rule", () => {
  it("allows a posted invoice with only its own payment; refuses repeats, shared payments and adjustments", () => {
    assert.equal(deliveryVoidBlock({ status: "POSTED", sharedPayments: [], adjustments: 0 }), null);
    assert.match(deliveryVoidBlock({ status: "VOIDED", sharedPayments: [], adjustments: 0 })!, /already been voided/);
    assert.match(deliveryVoidBlock({ status: "POSTED", sharedPayments: ["RCPT-2026-000004"], adjustments: 0 })!, /RCPT-2026-000004 also covers other invoices/);
    assert.match(deliveryVoidBlock({ status: "POSTED", sharedPayments: [], adjustments: 1 })!, /balance reduction/);
  });
});

describe("editing a posted invoice (T121)", () => {
  it("an edit may use what the invoice already holds of a batch", () => {
    const held = heldByBatch([
      { batchId: B1, quantity: "10.000" },
      { batchId: B2, quantity: "2.5" },
    ]);
    assert.equal(held.get(B1), "10.000");
    assert.equal(availableForEdit("0", held.get(B1)), "10.000"); // the invoice emptied the batch: its 10 are still usable
    assert.equal(availableForEdit("3.500", held.get(B2)), "6.000");
    assert.equal(availableForEdit("7", undefined), "7.000"); // a batch it doesn't hold: only what is left
  });

  it("refuses a voided invoice, a total below its balance reductions, and a new shop when money is on the invoice", () => {
    const base = { status: "POSTED" as const, shopChanged: false, postedPayments: 0, reductions: 0, newTotal: "1500.00", paid: "0.00", adjusted: "0.00" };
    assert.equal(deliveryEditBlock(base), null);
    assert.match(deliveryEditBlock({ ...base, status: "VOIDED" })!, /voided/);
    // Paid or partly paid: any total is allowed (T129); below what was paid, the paid amount follows it.
    assert.equal(deliveryEditBlock({ ...base, paid: "1000.00", postedPayments: 1, newTotal: "1000.00" }), null);
    assert.equal(deliveryEditBlock({ ...base, paid: "1000.00", postedPayments: 1, newTotal: "999.99" }), null);
    assert.equal(deliveryEditBlock({ ...base, paid: "600.00", adjusted: "500.00", postedPayments: 1, reductions: 1, newTotal: "500.00" }), null);
    // Balance reductions can't be undone by an edit: the total must still cover them.
    assert.match(deliveryEditBlock({ ...base, paid: "600.00", adjusted: "500.00", postedPayments: 1, reductions: 1, newTotal: "499.99" })!, /less than the balance reductions applied to this invoice \(Rs\. 500\.00\)/);
    // The shop may change on an unpaid invoice, never while its payments or reductions are in force.
    assert.equal(deliveryEditBlock({ ...base, shopChanged: true }), null);
    assert.match(deliveryEditBlock({ ...base, shopChanged: true, postedPayments: 1, paid: "100.00" })!, /shop can't be changed/);
    assert.match(deliveryEditBlock({ ...base, shopChanged: true, reductions: 1, adjusted: "50.00" })!, /shop can't be changed/);
  });

  it("a paid invoice edited below what was paid: the paid amount follows the new total (T129 scenarios A-D)", () => {
    // A: paid 50,000, raised to 60,000 -> nothing comes off; 10,000 outstanding.
    assert.equal(paymentExcess({ newTotal: "60000.00", paid: "50000.00", adjusted: "0.00" }), "0.00");
    // B: paid 50,000, cut to 40,000 -> 10,000 comes off (handed back); paid 40,000, outstanding 0.
    assert.equal(paymentExcess({ newTotal: "40000.00", paid: "50000.00", adjusted: "0.00" }), "10000.00");
    // C: paid 20,000, raised to 65,000; D: paid 20,000, cut to 35,000 -> nothing comes off.
    assert.equal(paymentExcess({ newTotal: "65000.00", paid: "20000.00", adjusted: "0.00" }), "0.00");
    assert.equal(paymentExcess({ newTotal: "35000.00", paid: "20000.00", adjusted: "0.00" }), "0.00");
    // Reductions stay; only paid money comes off, never more than was paid.
    assert.equal(paymentExcess({ newTotal: "900.00", paid: "600.00", adjusted: "500.00" }), "200.00");
    assert.equal(paymentExcess({ newTotal: "500.00", paid: "600.00", adjusted: "500.00" }), "600.00");
  });

  it("takes the excess from the latest receipts first, each by at most its share of this invoice", () => {
    const payments = [
      { id: "latest", onInvoice: "3000.00" },
      { id: "earlier", onInvoice: "5000.00" },
      { id: "oldest", onInvoice: "2000.00" },
    ];
    assert.deepEqual(paymentReductionPlan(payments, "2500.00"), [{ id: "latest", take: "2500.00" }]);
    assert.deepEqual(paymentReductionPlan(payments, "4000.00"), [
      { id: "latest", take: "3000.00" },
      { id: "earlier", take: "1000.00" },
    ]);
    assert.deepEqual(paymentReductionPlan(payments, "0.00"), []);
    assert.deepEqual(paymentReductionPlan([{ id: "none", onInvoice: "0.00" }, ...payments], "100.00"), [{ id: "latest", take: "100.00" }]);
  });

  it("recognises an unchanged invoice whatever the number formatting or line order", () => {
    const a = { shopId: SHOP, deliveryDate: TODAY, invoiceNote: null, internalNotes: "x", lines: [line(B1, "10"), line(B2, "2.5", "150.00", "175")] };
    const b = { ...a, lines: [line(B2, "2.500", "150", "175.00"), line(B1, "10.000", "150.00", "175.00")] };
    assert.equal(sameInvoiceContent(a, b), true);
    assert.equal(sameInvoiceContent(a, { ...b, invoiceNote: "" }), true); // empty note = no note
    assert.equal(sameInvoiceContent(a, { ...b, lines: [line(B1, "11"), line(B2, "2.5")] }), false); // quantity
    assert.equal(sameInvoiceContent(a, { ...b, lines: [line(B1, "10", "151"), line(B2, "2.5")] }), false); // selling price
    assert.equal(sameInvoiceContent(a, { ...b, lines: [line(B1, "10")] }), false); // a line removed
    assert.equal(sameInvoiceContent(a, { ...b, deliveryDate: "2026-12-22" }), false);
    assert.equal(sameInvoiceContent(a, { ...b, shopId: B3 }), false);
  });

  it("validates an edit without payment fields, with a reason, keeping the invoice's own shop and batches", () => {
    const edit = { held: new Set([B1]), shopUnchanged: true };
    // No request id and no payment needed; a reason is.
    const missing = deliver([line(B1, "5")], { requestId: "", amountReceived: "999", paymentMethod: "" }, { edit });
    assert.equal(missing.ok, false);
    assert.deepEqual(Object.keys(!missing.ok ? missing.errors : {}), ["editReason"]);
    const ok = deliver([line(B1, "5")], { requestId: "", amountReceived: "999", editReason: "Wrong quantity" }, { edit });
    assert.ok(ok.ok);
    assert.equal(ok.ok && ok.value.reason, "Wrong quantity");
    // T134: an order still waiting for delivery can be changed without a reason.
    assert.ok(deliver([line(B1, "5")], { requestId: "" }, { edit: { ...edit, pending: true } }).ok);
    // T135: a delivered order's date is its delivery (sale) date, never before its order date.
    const early = deliver([line(B1, "5")], { requestId: "", editReason: "Fix", deliveryDate: "2026-12-20" }, { edit: { ...edit, orderedOn: "2026-12-21" } });
    assert.match(!early.ok ? early.errors.deliveryDate[0] : "", /can't be before the order date \(2026-12-21\)/);
    assert.ok(deliver([line(B1, "5")], { requestId: "", editReason: "Fix", deliveryDate: "2026-12-22" }, { edit: { ...edit, orderedOn: "2026-12-21" } }).ok);
    // The invoice's own shop may have been deactivated since; another inactive shop is refused.
    assert.ok(deliver([line(B1, "5")], { editReason: "Fix" }, { edit, shop: { isActive: false } }).ok);
    assert.equal(deliver([line(B1, "5")], { editReason: "Fix" }, { edit: { ...edit, shopUnchanged: false }, shop: { isActive: false } }).ok, false);
    // A batch it holds stays usable if its product was deactivated; a new one isn't.
    const inactive = new Map(BATCHES);
    inactive.set(B1, batch(B1, { product: { nameEn: "Sunlight Soap", isActive: false, allowsDecimal: false } }));
    inactive.set(B2, batch(B2, { product: { nameEn: "Sunlight Soap", isActive: false, allowsDecimal: false } }));
    assert.ok(deliver([line(B1, "5")], { editReason: "Fix" }, { edit, batches: inactive }).ok);
    assert.equal(deliver([line(B2, "5")], { editReason: "Fix" }, { edit, batches: inactive }).ok, false);
    // Still never more than the batch can give (its available quantity already includes what the invoice holds).
    const more = deliver([line(B1, "51")], { editReason: "Fix" }, { edit });
    assert.equal(more.ok, false);
    assert.match(!more.ok ? more.errors["lines.0.quantity"][0] : "", /Only 50 available/);
  });
});
