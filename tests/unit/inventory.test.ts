import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  ADJUSTMENT_REASONS,
  adjustmentReversalBlock,
  batchStateOf,
  grnLineVoidable,
  movementKindOf,
  stockStatusOf,
} from "../../lib/inventory/rules";
import { type AdjustableBatch, parseQuantity, validateAdjustment } from "../../lib/inventory/validation";

const REQUEST = "0190a000-0000-7000-8000-00000000beef";
const BATCH: AdjustableBatch = { status: "ACTIVE", remaining: "17.000", unitCost: "208.3333", allowsDecimal: false, firstReceivedDay: "2026-12-20" };
const TODAY = "2026-12-23";

function adjust(fields: Record<string, string>, batch: Partial<AdjustableBatch> = {}) {
  const data = new FormData();
  const all = { requestId: REQUEST, direction: "decrease", quantity: "2", reason: "DAMAGED", note: "Crushed carton", date: TODAY, ...fields };
  for (const [k, v] of Object.entries(all)) data.set(k, v);
  return validateAdjustment(data, { batch: { ...BATCH, ...batch }, today: TODAY });
}

describe("stock status (reorder level)", () => {
  it("out of stock when nothing is available, whatever the level", () => {
    assert.equal(stockStatusOf("0", "0"), "OUT_OF_STOCK");
    assert.equal(stockStatusOf("0.000", "20"), "OUT_OF_STOCK");
  });
  it("low stock at or below the reorder level", () => {
    assert.equal(stockStatusOf("20", "20"), "LOW_STOCK");
    assert.equal(stockStatusOf("19.999", "20"), "LOW_STOCK");
    assert.equal(stockStatusOf("0.001", "0.5"), "LOW_STOCK");
  });
  it("in stock above the level; a level of 0 never makes a product low", () => {
    assert.equal(stockStatusOf("20.001", "20"), "IN_STOCK");
    assert.equal(stockStatusOf("1", "0"), "IN_STOCK");
  });
});

describe("batch state", () => {
  it("received batches are in stock or depleted; others keep their status", () => {
    assert.equal(batchStateOf("ACTIVE", "3.000"), "IN_STOCK");
    assert.equal(batchStateOf("ACTIVE", "0.000"), "DEPLETED");
    assert.equal(batchStateOf("PENDING_RECEIPT", "0"), "PENDING");
    assert.equal(batchStateOf("VOIDED", "0"), "VOIDED");
  });
});

describe("movement kinds", () => {
  it("adjustments show their direction; other types are unchanged", () => {
    assert.equal(movementKindOf("ADJUSTMENT", "-2.000"), "ADJUSTMENT_OUT");
    assert.equal(movementKindOf("ADJUSTMENT", "5.000"), "ADJUSTMENT_IN");
    assert.equal(movementKindOf("GRN_RECEIPT", "17.000"), "GRN_RECEIPT");
    assert.equal(movementKindOf("DELIVERY_OUT", "-1.000"), "DELIVERY_OUT");
  });
});

describe("stock adjustment validation", () => {
  it("a valid decrease gives the signed change, the new balance and its value at cost", () => {
    const result = adjust({ quantity: "2" });
    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.deepEqual(
      [result.value.direction, result.value.quantity, result.value.change, result.value.remainingAfter, result.value.value, result.value.reason],
      ["decrease", "2.000", "-2.000", "15.000", "416.67", "DAMAGED"],
    );
  });

  it("a valid increase (count correction) can raise a depleted batch", () => {
    const result = adjust({ direction: "increase", quantity: "3", reason: "COUNT_CORRECTION" }, { remaining: "0.000" });
    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.deepEqual([result.value.change, result.value.remainingAfter], ["3.000", "3.000"]);
  });

  it("a decrease can take everything but never more than the batch holds (no negative stock)", () => {
    assert.equal(adjust({ quantity: "17" }).ok, true);
    const result = adjust({ quantity: "17.001" }, { allowsDecimal: true });
    assert.equal(result.ok, false);
    if (result.ok) return;
    assert.match(result.errors.quantity[0], /Only 17 available in this batch/);
  });

  it("rejects zero, negative, non-numeric and over-precise quantities", () => {
    for (const quantity of ["0", "-1", "abc", "", "1.2345", "1e3"]) {
      const result = adjust({ quantity }, { allowsDecimal: true });
      assert.equal(result.ok, false, quantity);
      if (!result.ok) assert.ok(result.errors.quantity, quantity);
    }
  });

  it("whole units (pieces) reject fractions; decimal units (kg) accept 3 decimals", () => {
    const pieces = adjust({ quantity: "1.5" });
    assert.equal(pieces.ok, false);
    if (!pieces.ok) assert.match(pieces.errors.quantity[0], /whole numbers/);
    const kg = adjust({ quantity: "1.125" }, { allowsDecimal: true });
    assert.equal(kg.ok, true);
    if (kg.ok) assert.equal(kg.value.remainingAfter, "15.875");
  });

  it("loss reasons can't add stock, and reversals can't be chosen by hand", () => {
    for (const reason of ["DAMAGED", "EXPIRED", "LOST_OR_STOLEN", "RETURNED_TO_SUPPLIER", "REVERSAL"]) {
      const result = adjust({ direction: "increase", reason });
      assert.equal(result.ok, false, reason);
      if (!result.ok) assert.ok(result.errors.reason, reason);
    }
    assert.ok(!ADJUSTMENT_REASONS.decrease.includes("REVERSAL"));
    assert.deepEqual(ADJUSTMENT_REASONS.increase, ["COUNT_CORRECTION", "OTHER"]);
  });

  it("requires a direction, a reason and an explanation of 3–500 characters", () => {
    const result = adjust({ direction: "sideways", reason: "", note: "ok" });
    assert.equal(result.ok, false);
    if (result.ok) return;
    assert.ok(result.errors.direction && result.errors.reason && result.errors.note);
    const long = adjust({ note: "x".repeat(501) });
    assert.equal(long.ok, false);
  });

  it("the date can't be before the batch arrived, outside 2000-2099, or invalid; a future date is fine (T133)", () => {
    for (const date of ["2100-01-01", "2026-12-19", "2026-02-31", "23/12/2026"]) {
      const result = adjust({ date });
      assert.equal(result.ok, false, date);
      if (!result.ok) assert.ok(result.errors.date, date);
    }
    assert.equal(adjust({ date: "2026-12-20" }).ok, true);
    assert.equal(adjust({ date: "2026-12-24" }).ok, true);
  });

  it("only received (ACTIVE) batches can be adjusted, and the form needs its one-time id", () => {
    for (const status of ["PENDING_RECEIPT", "VOIDED"] as const) {
      const result = adjust({ direction: "increase", reason: "OTHER", quantity: "1" }, { status, remaining: "0" });
      assert.equal(result.ok, false);
      if (!result.ok) assert.ok(result.errors.batchId);
    }
    const noId = adjust({ requestId: "not-a-uuid" });
    assert.equal(noId.ok, false);
    if (!noId.ok) assert.ok(noId.errors.form);
  });
});

describe("reorder level input", () => {
  it("accepts 0 and positive values; rejects negatives and fractions for whole units", () => {
    assert.deepEqual(parseQuantity("0", false, { allowZero: true }), { ok: true, value: "0.000" });
    assert.deepEqual(parseQuantity("12.5", true, { allowZero: true }), { ok: true, value: "12.500" });
    assert.equal(parseQuantity("-1", true, { allowZero: true }).ok, false);
    assert.equal(parseQuantity("2.5", false, { allowZero: true }).ok, false);
  });
});

describe("stock reserved by orders waiting for delivery (T135)", () => {
  it("a decrease can take only what no pending order reserves", () => {
    const ok = adjust({ quantity: "12" }, { reserved: "5.000" });
    assert.ok(ok.ok);
    assert.equal(ok.value.remainingAfter, "5.000"); // the physical stock left still covers the reservations
    const over = adjust({ quantity: "13" }, { reserved: "5.000" });
    assert.ok(!over.ok);
    assert.match(over.errors.quantity[0], /Only 12 can be taken from this batch: 5 of its 17 is reserved for orders waiting for delivery/);
    assert.ok(adjust({ direction: "increase", quantity: "3", reason: "COUNT_CORRECTION" }, { reserved: "17.000" }).ok); // an increase is always fine
  });
});

describe("reversing an adjustment", () => {
  it("allowed once; never for a reversal itself", () => {
    assert.equal(adjustmentReversalBlock({ reason: "DAMAGED", reversed: false, quantityChange: "-2.000", batchRemaining: "0" }), null);
    assert.match(adjustmentReversalBlock({ reason: "DAMAGED", reversed: true, quantityChange: "-2.000", batchRemaining: "5" })!, /already been reversed/);
    assert.match(adjustmentReversalBlock({ reason: "REVERSAL", reversed: false, quantityChange: "2.000", batchRemaining: "5" })!, /itself a reversal/);
  });
  it("an increase can be reversed only while its stock is still in the batch", () => {
    assert.equal(adjustmentReversalBlock({ reason: "COUNT_CORRECTION", reversed: false, quantityChange: "3.000", batchRemaining: "3.000" }), null);
    assert.match(adjustmentReversalBlock({ reason: "COUNT_CORRECTION", reversed: false, quantityChange: "3.000", batchRemaining: "2.999" })!, /already been used/);
    // T135: never the stock that orders waiting for delivery reserve.
    assert.equal(adjustmentReversalBlock({ reason: "COUNT_CORRECTION", reversed: false, quantityChange: "3.000", batchRemaining: "5.000", reserved: "2.000" }), null);
    assert.match(adjustmentReversalBlock({ reason: "COUNT_CORRECTION", reversed: false, quantityChange: "3.000", batchRemaining: "5.000", reserved: "2.001" })!, /reserved for orders waiting for delivery/);
  });
});

describe("voiding a GRN after stock changes", () => {
  it("voidable while the accepted stock is untouched", () => {
    assert.equal(grnLineVoidable({ accepted: "17", remaining: "17", initial: "17" }), true);
    assert.equal(grnLineVoidable({ accepted: "0", remaining: "0", initial: "0" }), true);
    // a later GRN on the same batch still leaves stock that was received
    assert.equal(grnLineVoidable({ accepted: "3", remaining: "20", initial: "20" }), true);
  });
  it("blocked once some of that stock was delivered or adjusted out", () => {
    assert.equal(grnLineVoidable({ accepted: "17", remaining: "15", initial: "17" }), false);
  });
  it("blocked when it is the only receipt and an adjustment added stock (the batch would hold stock with no receipt)", () => {
    assert.equal(grnLineVoidable({ accepted: "17", remaining: "20", initial: "17" }), false);
  });
});
