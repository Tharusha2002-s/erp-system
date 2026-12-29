import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { validatePayment, validatePurchase } from "../../lib/purchases/validation";

const SUPPLIER = "0190a000-0000-7000-8000-000000000001";
const SOAP = "0190a000-0000-7000-8000-0000000000a1"; // pieces
const RICE = "0190a000-0000-7000-8000-0000000000b2"; // kg
const units: Record<string, boolean> = { [SOAP]: false, [RICE]: true };

function form(fields: Record<string, string>, lines: unknown[]) {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  data.set("lines", JSON.stringify(lines));
  return data;
}
const run = (fields: Record<string, string>, lines: unknown[]) =>
  validatePurchase(form({ supplierId: SUPPLIER, purchaseDate: "2026-12-20", ...fields }, lines), {
    today: "2026-12-23",
    allowsDecimal: (id) => units[id],
  });

describe("validatePurchase", () => {
  it("accepts a valid purchase and computes exact totals", () => {
    const result = run({}, [
      { productId: SOAP, quantity: "24", unitCost: "208.3333", recommendedUnitPrice: "230" },
      { productId: RICE, quantity: "1.25", unitCost: "480", recommendedUnitPrice: "520.50" },
    ]);
    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.deepEqual(
      // Purchases carry no selling price any more (owner's decision): a submitted one is ignored, 0.00 is stored.
      result.value.lines.map((l) => [l.quantity, l.unitCost, l.recommendedUnitPrice, l.lineTotal]),
      [
        ["24.000", "208.3333", "0.00", "5000.00"],
        ["1.250", "480.0000", "0.00", "600.00"],
      ],
    );
    assert.equal(result.value.total, "5600.00");
  });

  it("rejects zero, negative and non-numeric quantities and prices", () => {
    const result = run({}, [
      { productId: SOAP, quantity: "0", unitCost: "-5", recommendedRetailPrice: "abc" },
      { productId: RICE, quantity: "-1", unitCost: "1e3", recommendedRetailPrice: "1.234" },
    ]);
    assert.equal(result.ok, false);
    if (result.ok) return;
    assert.match(result.errors["lines.0.quantity"][0], /more than 0/);
    assert.ok(result.errors["lines.0.unitCost"]);
    assert.ok(result.errors["lines.0.recommendedRetailPrice"]);
    assert.ok(result.errors["lines.1.quantity"]);
    assert.ok(result.errors["lines.1.unitCost"]);
    assert.ok(result.errors["lines.1.recommendedRetailPrice"]);
  });

  it("allows a zero buying price (free-issue goods)", () => {
    const result = run({}, [{ productId: SOAP, quantity: "5", unitCost: "0", recommendedUnitPrice: "0" }]);
    assert.equal(result.ok, true);
  });

  it("enforces whole numbers for piece units and up to 3 decimals for kg", () => {
    const result = run({}, [
      { productId: SOAP, quantity: "1.5", unitCost: "10", recommendedUnitPrice: "12" },
      { productId: RICE, quantity: "1.2345", unitCost: "10", recommendedUnitPrice: "12" },
    ]);
    assert.equal(result.ok, false);
    if (result.ok) return;
    assert.match(result.errors["lines.0.quantity"][0], /whole numbers/);
    assert.ok(result.errors["lines.1.quantity"]);
  });

  it("rejects duplicate products, unknown products and an empty purchase", () => {
    const dup = run({}, [
      { productId: SOAP, quantity: "1", unitCost: "1", recommendedUnitPrice: "1" },
      { productId: SOAP, quantity: "2", unitCost: "1", recommendedUnitPrice: "1" },
    ]);
    assert.equal(dup.ok, false);
    if (!dup.ok) assert.match(dup.errors["lines.1.productId"][0], /already/);

    const unknown = run({}, [{ productId: "0190a000-0000-7000-8000-0000000000ff", quantity: "1", unitCost: "1", recommendedUnitPrice: "1" }]);
    assert.equal(unknown.ok, false);

    const empty = run({}, []);
    assert.equal(empty.ok, false);
    if (!empty.ok) assert.match(empty.errors.lines[0], /at least one/);
  });

  it("rejects a missing supplier, unrealistic dates and malformed line data; a future date is fine (T133)", () => {
    const result = validatePurchase(form({ supplierId: "", purchaseDate: "2100-01-01" }, []), { today: "2026-12-23", allowsDecimal: () => true });
    assert.equal(result.ok, false);
    if (result.ok) return;
    assert.ok(result.errors.supplierId);
    assert.match(result.errors.purchaseDate[0], /realistic date/);
    const future = validatePurchase(form({ supplierId: "", purchaseDate: "2026-12-24" }, []), { today: "2026-12-23", allowsDecimal: () => true });
    assert.ok(!future.ok && !future.errors.purchaseDate);

    const broken = new FormData();
    broken.set("supplierId", SUPPLIER);
    broken.set("purchaseDate", "2026-12-20");
    broken.set("lines", "{not json");
    const parsed = validatePurchase(broken, { today: "2026-12-23", allowsDecimal: () => true });
    assert.equal(parsed.ok, false);
  });
});

describe("validatePayment", () => {
  const pay = (fields: Record<string, string>) => {
    const data = new FormData();
    for (const [key, value] of Object.entries(fields)) data.set(key, value);
    return validatePayment(data, "5000.00");
  };

  it("accepts 0 (credit) and partial or full payment", () => {
    assert.deepEqual(pay({ amountPaid: "0" }), { ok: true, value: { amount: "0.00", method: null, reference: null, alreadyPaid: false } });
    assert.deepEqual(pay({ paymentKind: "now", amountPaid: "2000", paymentMethod: "CASH" }), { ok: true, value: { amount: "2000.00", method: "CASH", reference: null, alreadyPaid: false } });
    assert.equal(pay({ amountPaid: "2000", paymentMethod: "CASH" }).ok, true);
    assert.equal(pay({ amountPaid: "5000.00", paymentMethod: "BANK_TRANSFER", paymentReference: "TRX-1" }).ok, true);
  });

  it("rejects overpayment, negative amounts and a missing method", () => {
    assert.equal(pay({ amountPaid: "5000.01", paymentMethod: "CASH" }).ok, false);
    assert.equal(pay({ amountPaid: "-1", paymentMethod: "CASH" }).ok, false);
    assert.equal(pay({ amountPaid: "100" }).ok, false);
    assert.equal(pay({ amountPaid: "100", paymentMethod: "BITCOIN" }).ok, false);
  });

  it("Already paid (before the ERP) takes no money: no amount, method or reference, whatever the other fields say", () => {
    const expected = { ok: true, value: { amount: "0.00", method: null, reference: null, alreadyPaid: true } };
    assert.deepEqual(pay({ paymentKind: "already-paid" }), expected);
    // Leftover payment fields (typed before choosing Already paid) are ignored, even invalid ones.
    assert.deepEqual(pay({ paymentKind: "already-paid", amountPaid: "9999999", paymentMethod: "BITCOIN", paymentReference: "x".repeat(500) }), expected);
    // Anything else is the usual amount entered.
    assert.equal(pay({ paymentKind: "paid", amountPaid: "100" }).ok, false); // still needs a method
  });

  it("Pay now takes exactly the total (whatever was typed) and needs a method", () => {
    assert.deepEqual(pay({ paymentKind: "full", amountPaid: "1", paymentMethod: "CASH" }), { ok: true, value: { amount: "5000.00", method: "CASH", reference: null, alreadyPaid: false } });
    assert.deepEqual(Object.keys((pay({ paymentKind: "full" }) as { errors: object }).errors), ["paymentMethod"]);
  });

  it("Partially paid needs more than 0 and less than the total", () => {
    assert.deepEqual(pay({ paymentKind: "partial", amountPaid: "2000", paymentMethod: "BANK_TRANSFER", paymentReference: "TRX-9" }), {
      ok: true,
      value: { amount: "2000.00", method: "BANK_TRANSFER", reference: "TRX-9", alreadyPaid: false },
    });
    assert.match((pay({ paymentKind: "partial", amountPaid: "0", paymentMethod: "CASH" }) as { errors: Record<string, string[]> }).errors.amountPaid[0], /Credit \/ Unpaid/);
    assert.match((pay({ paymentKind: "partial", amountPaid: "5000", paymentMethod: "CASH" }) as { errors: Record<string, string[]> }).errors.amountPaid[0], /choose Pay now/);
    assert.match((pay({ paymentKind: "partial", amountPaid: "5000.01", paymentMethod: "CASH" }) as { errors: Record<string, string[]> }).errors.amountPaid[0], /can't be more/);
  });

  it("Credit / Unpaid records no payment, whatever the other fields say", () => {
    assert.deepEqual(pay({ paymentKind: "credit", amountPaid: "999", paymentMethod: "CASH" }), { ok: true, value: { amount: "0.00", method: null, reference: null, alreadyPaid: false } });
  });
});
