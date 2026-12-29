import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { allocationFigures, deliveryTotals, marginPercent } from "../../lib/deliveries/rules";
import { parseFixed, toPlainString as s } from "../../lib/fixed-decimal";
import {
  completeBlock,
  deliveryDayProblem,
  deliveryPaymentSummary,
  maxReceivable,
  orderStateOf,
  splitDeliveryPayment,
} from "../../lib/orders/rules";

describe("collect order (T134): the owner's batch example", () => {
  it("B-2026-000053: 2 packets at Rs. 760 (bought at Rs. 750, retail Rs. 1,000)", () => {
    const f = allocationFigures({ quantity: "2", distributorPrice: "760", retailPrice: "1000", unitCost: "750.0000" })!;
    assert.equal(s(f.total), "1520.00"); // line total
    assert.equal(s(f.cost), "1500.00"); // cost (this batch)
    assert.equal(s(f.profit), "20.00"); // gross profit
    assert.equal(marginPercent(f.profit, f.total, 2)?.toFixed(2), "1.32"); // gross profit %
    assert.equal(marginPercent(f.profit, f.total)?.toFixed(1), "1.3");
    assert.equal(s(f.shopProfit), "480.00"); // shop margin: (1,000 - 760) x 2
  });
  it("two batches of one product add up; each keeps its own buying price", () => {
    const a = allocationFigures({ quantity: "5", distributorPrice: "100", retailPrice: "120", unitCost: "70.0000" })!;
    const b = allocationFigures({ quantity: "10", distributorPrice: "100", retailPrice: "120", unitCost: "75.0000" })!;
    const totals = deliveryTotals([a, b]);
    assert.equal(s(totals.total), "1500.00");
    assert.equal(s(totals.cost), "1100.00");
    assert.equal(s(totals.profit), "400.00");
    assert.equal(s(totals.shopProfit), "300.00");
    assert.equal(s(totals.quantity), "15.000");
  });
  it("editing by difference: 10 -> 8 at Rs. 100 (bought at Rs. 70) takes Rs. 200 revenue, Rs. 140 cost, Rs. 60 profit off", () => {
    const before = allocationFigures({ quantity: "10", distributorPrice: "100", retailPrice: "120", unitCost: "70.0000" })!;
    const after = allocationFigures({ quantity: "8", distributorPrice: "100", retailPrice: "120", unitCost: "70.0000" })!;
    const diff = (x: { units: bigint; scale: number }, y: { units: bigint; scale: number }) => (Number(x.units - y.units) / 10 ** x.scale).toFixed(2);
    assert.equal(diff(before.total, after.total), "200.00");
    assert.equal(diff(before.cost, after.cost), "140.00");
    assert.equal(diff(before.profit, after.profit), "60.00");
  });
});

describe("collect order (T134): stages", () => {
  it("pending until delivered; a voided invoice is a cancelled order at any stage", () => {
    assert.equal(orderStateOf("POSTED", "PENDING_DELIVERY"), "PENDING_DELIVERY");
    assert.equal(orderStateOf("POSTED", "DELIVERED"), "DELIVERED");
    assert.equal(orderStateOf("VOIDED", "PENDING_DELIVERY"), "CANCELLED");
    assert.equal(orderStateOf("VOIDED", "DELIVERED"), "CANCELLED");
  });
  it("only a posted order still waiting can be delivered, once", () => {
    assert.equal(completeBlock({ status: "POSTED", fulfilment: "PENDING_DELIVERY", orderNumber: "ORD-2026-000001" }), null);
    assert.match(completeBlock({ status: "POSTED", fulfilment: "DELIVERED", orderNumber: "ORD-2026-000001" })!, /already been delivered/);
    assert.match(completeBlock({ status: "VOIDED", fulfilment: "PENDING_DELIVERY", orderNumber: "ORD-2026-000001" })!, /cancelled/);
    assert.match(completeBlock({ status: "POSTED", fulfilment: "DELIVERED", orderNumber: null })!, /already been delivered/);
  });
  it("delivered on or after the order date", () => {
    assert.equal(deliveryDayProblem("2026-12-29", "2026-12-29"), null);
    assert.equal(deliveryDayProblem("2026-12-29", "2026-12-31"), null);
    assert.match(deliveryDayProblem("2026-12-29", "2026-12-28")!, /before the order date/);
  });
});

describe("complete delivery (T134): payment collection", () => {
  it("full payment: old Rs. 5,000 + order Rs. 10,000, paid Rs. 15,000 -> nothing owed", () => {
    assert.deepEqual(deliveryPaymentSummary({ previous: "5000", total: "10000", received: "15000" }), {
      previous: "5000.00",
      total: "10000.00",
      payable: "15000.00",
      received: "15000.00",
      unpaid: "0.00",
      final: "0.00",
    });
    assert.deepEqual(splitDeliveryPayment("15000", "10000"), { onInvoice: "10000.00", toOlder: "5000.00" }); // this order first
  });
  it("partial payment: paid Rs. 8,000 -> Rs. 2,000 unpaid on this order, Rs. 7,000 owed", () => {
    const summary = deliveryPaymentSummary({ previous: "5000", total: "10000", received: "8000" });
    assert.equal(summary.unpaid, "2000.00");
    assert.equal(summary.final, "7000.00");
    assert.deepEqual(splitDeliveryPayment("8000", "10000"), { onInvoice: "8000.00", toOlder: "0.00" });
  });
  it("no payment: Rs. 15,000 owed; the order amount is added once", () => {
    const summary = deliveryPaymentSummary({ previous: "5000", total: "10000", received: "0" });
    assert.equal(summary.payable, "15000.00");
    assert.equal(summary.unpaid, "10000.00");
    assert.equal(summary.final, "15000.00");
  });
  it("never more than everything owed with the order (no advance payments)", () => {
    assert.equal(maxReceivable("5000", "10000"), "15000.00");
    assert.equal(maxReceivable("0", "10000"), "10000.00");
    assert.equal(maxReceivable("-50", "10000"), "10000.00"); // a credit never raises the limit
    assert.ok(parseFixed(maxReceivable("0.10", "0.20"), 2));
  });
});
