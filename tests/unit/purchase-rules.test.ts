import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { canCancel, canEditDetails, canEditLines, canMarkAlreadyPaid, canPlaceOrder, canUndoAlreadyPaid, deriveReceiptStatus, type PurchaseFacts } from "../../lib/purchases/rules";

const facts = (status: PurchaseFacts["status"], extra: Partial<PurchaseFacts> = {}): PurchaseFacts => ({
  status,
  hasReceipts: false,
  hasGrns: false,
  ...extra,
});

describe("receipt status from received quantities", () => {
  it("nothing received -> ORDERED", () => {
    assert.equal(deriveReceiptStatus([{ quantity: "24", receivedQuantity: "0" }, { quantity: "10", receivedQuantity: "0.000" }]), "ORDERED");
  });

  it("some received -> PARTIALLY_RECEIVED", () => {
    assert.equal(deriveReceiptStatus([{ quantity: "24", receivedQuantity: "10" }, { quantity: "10", receivedQuantity: "0" }]), "PARTIALLY_RECEIVED");
  });

  it("one line complete, another short -> still PARTIALLY_RECEIVED (never fully received early)", () => {
    assert.equal(deriveReceiptStatus([{ quantity: "24", receivedQuantity: "24" }, { quantity: "10", receivedQuantity: "9.999" }]), "PARTIALLY_RECEIVED");
  });

  it("every line complete -> RECEIVED", () => {
    assert.equal(deriveReceiptStatus([{ quantity: "24.000", receivedQuantity: "24" }, { quantity: "1.25", receivedQuantity: "1.250" }]), "RECEIVED");
  });

  it("rejects received quantities above ordered", () => {
    assert.throws(() => deriveReceiptStatus([{ quantity: "10", receivedQuantity: "10.001" }]), /exceeds/);
  });
});

describe("workflow decisions", () => {
  it("drafts: editable, orderable, cancellable", () => {
    assert.equal(canEditLines(facts("DRAFT")).allowed, true);
    assert.equal(canPlaceOrder(facts("DRAFT")).allowed, true);
    assert.equal(canCancel(facts("DRAFT")).allowed, true);
  });

  it("ordered with nothing received: lines editable and cancellable, but not re-orderable", () => {
    assert.equal(canEditLines(facts("ORDERED")).allowed, true);
    assert.equal(canCancel(facts("ORDERED")).allowed, true);
    assert.equal(canPlaceOrder(facts("ORDERED")).allowed, false);
  });

  it("any receipt or GRN locks lines and blocks cancellation", () => {
    for (const extra of [{ hasReceipts: true }, { hasGrns: true }]) {
      assert.equal(canEditLines(facts("ORDERED", extra)).allowed, false);
      assert.equal(canCancel(facts("ORDERED", extra)).allowed, false);
    }
    for (const status of ["PARTIALLY_RECEIVED", "RECEIVED"] as const) {
      assert.equal(canEditLines(facts(status, { hasReceipts: true })).allowed, false);
      assert.equal(canCancel(facts(status, { hasReceipts: true })).allowed, false);
      assert.equal(canEditDetails(facts(status, { hasReceipts: true })).allowed, true); // notes/reference only
    }
  });

  it("cancelled purchases are read-only", () => {
    const cancelled = facts("CANCELLED");
    for (const decide of [canEditLines, canEditDetails, canPlaceOrder, canCancel]) {
      assert.equal(decide(cancelled).allowed, false);
    }
  });
});

describe("already paid on an existing purchase (T122)", () => {
  it("can be marked on a placed or received purchase that still owes something", () => {
    for (const status of ["ORDERED", "PARTIALLY_RECEIVED", "RECEIVED"] as const) assert.deepEqual(canMarkAlreadyPaid({ status, outstanding: "5000.00" }), { allowed: true });
    assert.match((canMarkAlreadyPaid({ status: "DRAFT", outstanding: "0.00" }) as { reason: string }).reason, /Place the order first/);
    assert.match((canMarkAlreadyPaid({ status: "CANCELLED", outstanding: "0.00" }) as { reason: string }).reason, /cancelled/);
    assert.match((canMarkAlreadyPaid({ status: "RECEIVED", outstanding: "0.00" }) as { reason: string }).reason, /Nothing is owed/);
    assert.equal(canMarkAlreadyPaid({ status: "RECEIVED", outstanding: "0.01" }).allowed, true);
  });
  it("can be undone only where it was recorded", () => {
    assert.deepEqual(canUndoAlreadyPaid({ status: "RECEIVED", paidBefore: "5000.00" }), { allowed: true });
    assert.equal(canUndoAlreadyPaid({ status: "RECEIVED", paidBefore: "0.00" }).allowed, false);
    assert.equal(canUndoAlreadyPaid({ status: "CANCELLED", paidBefore: "5000.00" }).allowed, false);
  });
});
