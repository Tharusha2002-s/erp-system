import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  deliveredByProduct,
  deliveryPaymentSummary,
  maxReceivable,
  orderLineTotal,
  orderProgress,
  orderTotal,
  splitDeliveryPayment,
  statusAfterDelivery,
  statusAfterVoid,
  suggestBatches,
} from "../../lib/orders/rules";
import { validateOrder } from "../../lib/orders/validation";

const A = "0190a000-0000-7000-8000-00000000000a";
const B = "0190a000-0000-7000-8000-00000000000b";
const C = "0190a000-0000-7000-8000-00000000000c";
const D = "0190a000-0000-7000-8000-00000000000d";

describe("shop orders (T132): totals and progress", () => {
  it("line total = round(quantity x price, 2); the order total adds the lines", () => {
    assert.equal(orderLineTotal("3", "33.33"), "99.99");
    assert.equal(orderLineTotal("2.5", "180"), "450.00");
    assert.equal(orderLineTotal("0.333", "10"), "3.33");
    assert.equal(orderTotal([{ lineTotal: "450.00" }, { lineTotal: "100.00" }]), "550.00");
  });

  it("the owner's example: ordered A 10, B 5, C 8; delivered A 8, B 5, C 6 and an extra D 2", () => {
    const ordered = [
      { productId: A, quantity: "10" },
      { productId: B, quantity: "5" },
      { productId: C, quantity: "8" },
    ];
    // Delivered from several batches: they add up per product. D was not ordered.
    const delivered = deliveredByProduct([
      { productId: A, quantity: "5" },
      { productId: A, quantity: "3" },
      { productId: B, quantity: "5" },
      { productId: C, quantity: "6" },
      { productId: D, quantity: "2" },
    ]);
    const progress = orderProgress(ordered, delivered);
    assert.deepEqual(
      progress.lines.map((l) => [l.ordered, l.delivered, l.remaining]),
      [
        ["10.000", "8.000", "2.000"],
        ["5.000", "5.000", "0.000"],
        ["8.000", "6.000", "2.000"],
      ],
    );
    assert.equal(progress.complete, false);
    assert.equal(delivered.get(D), "2.000"); // kept on the invoice, never on the order
    // Short: the owner keeps the rest pending, or closes the order.
    assert.equal(statusAfterDelivery(progress.complete, "keep"), "PARTIALLY_DELIVERED");
    assert.equal(statusAfterDelivery(progress.complete, "close"), "DELIVERED");
    // Everything delivered (more than ordered counts as done): Delivered whatever was chosen.
    const all = orderProgress(ordered, deliveredByProduct([{ productId: A, quantity: "12" }, { productId: B, quantity: "5" }, { productId: C, quantity: "8" }]));
    assert.equal(all.complete, true);
    assert.equal(statusAfterDelivery(all.complete, "keep"), "DELIVERED");
  });

  it("voiding a delivery: nothing left delivered -> pending again; some -> partly or fully delivered", () => {
    assert.equal(statusAfterVoid(0, false), "PENDING");
    assert.equal(statusAfterVoid(1, false), "PARTIALLY_DELIVERED");
    assert.equal(statusAfterVoid(2, true), "DELIVERED");
  });

  it("suggests the oldest batches first, split when one isn't enough; says what stock can't cover", () => {
    const batches = [
      { id: "old", available: "4" },
      { id: "empty", available: "0" },
      { id: "new", available: "10" },
    ];
    assert.deepEqual(suggestBatches(batches, "3"), { allocations: [{ batchId: "old", quantity: "3.000" }], short: "0.000" });
    assert.deepEqual(suggestBatches(batches, "9"), {
      allocations: [
        { batchId: "old", quantity: "4.000" },
        { batchId: "new", quantity: "5.000" },
      ],
      short: "0.000",
    });
    assert.deepEqual(suggestBatches(batches, "20").short, "6.000");
  });
});

describe("shop orders (T132): payment at delivery", () => {
  it("scenario A, full payment: old Rs. 5,000 + delivery Rs. 10,000, paid Rs. 15,000 -> nothing owed", () => {
    assert.deepEqual(deliveryPaymentSummary({ previous: "5000", total: "10000", received: "15000" }), {
      previous: "5000.00",
      total: "10000.00",
      payable: "15000.00",
      received: "15000.00",
      unpaid: "0.00",
      final: "0.00",
    });
    assert.deepEqual(splitDeliveryPayment("15000", "10000"), { onInvoice: "10000.00", toOlder: "5000.00" }); // this delivery first
  });
  it("scenario B, partial payment: paid Rs. 8,000 -> Rs. 2,000 unpaid on this delivery, Rs. 7,000 owed", () => {
    const s = deliveryPaymentSummary({ previous: "5000", total: "10000", received: "8000" });
    assert.equal(s.unpaid, "2000.00");
    assert.equal(s.final, "7000.00");
    assert.deepEqual(splitDeliveryPayment("8000", "10000"), { onInvoice: "8000.00", toOlder: "0.00" });
  });
  it("scenario C, no payment: Rs. 15,000 owed; nothing paid on this delivery", () => {
    const s = deliveryPaymentSummary({ previous: "5000", total: "10000", received: "0" });
    assert.equal(s.unpaid, "10000.00");
    assert.equal(s.final, "15000.00");
  });
  it("never more than everything owed with the delivery (no advance payments)", () => {
    assert.equal(maxReceivable("5000", "10000"), "15000.00");
    assert.equal(maxReceivable("0", "10000"), "10000.00");
  });
});

describe("shop orders (T132): the order form", () => {
  const TODAY = "2026-12-29";
  const shop = { id: "0190a000-0000-7000-8000-0000000000s1".replace("s1", "51"), isActive: true };
  const products = new Map([
    [A, { isActive: true, allowsDecimal: false, nameEn: "Soap" }],
    [B, { isActive: true, allowsDecimal: true, nameEn: "Rice" }],
    [C, { isActive: false, allowsDecimal: false, nameEn: "Old Tea" }],
  ]);
  const form = (lines: unknown, fields: Record<string, string> = {}) => {
    const data = new FormData();
    for (const [k, v] of Object.entries({ requestId: "0190a000-0000-7000-8000-0000000000f1", shopId: shop.id, orderDate: TODAY, lines: JSON.stringify(lines), ...fields })) data.set(k, v);
    return data;
  };

  it("recomputes every line and the total; whole units stay whole", () => {
    const ok = validateOrder(form([{ productId: A, quantity: "10", unitPrice: "150" }, { productId: B, quantity: "2.5", unitPrice: "1,800.00" }]), { today: TODAY, shop, products });
    assert.ok(ok.ok);
    if (ok.ok) {
      assert.deepEqual(ok.value.lines.map((l) => l.lineTotal), ["1500.00", "4500.00"]);
      assert.equal(ok.value.total, "6000.00");
    }
  });

  it("refuses a missing shop, no products, a product twice, an inactive product, half a soap and a zero price", () => {
    const none = validateOrder(form([]), { today: TODAY, shop: null, products });
    assert.ok(!none.ok);
    if (!none.ok) assert.ok(none.errors.shopId && none.errors.lines);
    const bad = validateOrder(
      form([
        { productId: A, quantity: "1.5", unitPrice: "150" },
        { productId: A, quantity: "1", unitPrice: "150" },
        { productId: C, quantity: "1", unitPrice: "10" },
        { productId: B, quantity: "1", unitPrice: "0" },
      ]),
      { today: TODAY, shop, products },
    );
    assert.ok(!bad.ok);
    if (!bad.ok) {
      assert.match(bad.errors["lines.0.quantity"][0], /whole numbers/);
      assert.match(bad.errors["lines.1.productId"][0], /already on this order/);
      assert.match(bad.errors["lines.2.productId"][0], /inactive/);
      assert.match(bad.errors["lines.3.unitPrice"][0], /more than 0/);
    }
    // T133: a future order date is fine; a date outside 2000-2099 is a typing mistake.
    assert.ok(validateOrder(form([{ productId: A, quantity: "1", unitPrice: "1" }], { orderDate: "2027-01-01" }), { today: TODAY, shop, products }).ok);
    assert.ok(!validateOrder(form([{ productId: A, quantity: "1", unitPrice: "1" }], { orderDate: "2100-01-01" }), { today: TODAY, shop, products }).ok);
  });
});
