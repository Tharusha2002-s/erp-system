import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { allocationFigures, priceDefaults, priceWarnings } from "../../lib/deliveries/rules";
import { type DeliveryBatchInfo, validateDelivery } from "../../lib/deliveries/validation";
import { toPlainString } from "../../lib/fixed-decimal";
import { retailPriceOf, validatePurchase } from "../../lib/purchases/validation";

/** Shop retail price: entered on the purchase, kept with the batch, the default on deliveries. */

const SUPPLIER = "0190a000-0000-7000-8000-000000000001";
const MILK = "0190a000-0000-7000-8000-0000000000a1";
const TEA = "0190a000-0000-7000-8000-0000000000a2";

function purchase(lines: unknown[]) {
  const data = new FormData();
  data.set("supplierId", SUPPLIER);
  data.set("purchaseDate", "2026-12-20");
  data.set("lines", JSON.stringify(lines));
  return validatePurchase(data, { today: "2026-12-25", allowsDecimal: () => false });
}

describe("shop retail price on the purchase", () => {
  it("is saved per line: different batches of a product can have different retail prices", () => {
    const result = purchase([
      { productId: MILK, quantity: "10", unitCost: "2000", recommendedUnitPrice: "2200", recommendedRetailPrice: "2500" },
      { productId: TEA, quantity: "5", unitCost: "300", recommendedUnitPrice: "350", recommendedRetailPrice: "399.5" },
    ]);
    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.deepEqual(
      result.value.lines.map((l) => [l.unitCost, l.recommendedUnitPrice, l.recommendedRetailPrice]),
      [
        ["2000.0000", "2200.00", "2500.00"],
        ["300.0000", "350.00", "399.50"],
      ],
    );
  });

  it("is optional (purchases entered the old way still save, with no retail price)", () => {
    const result = purchase([{ productId: MILK, quantity: "10", unitCost: "2000", recommendedUnitPrice: "2200" }]);
    assert.equal(result.ok, true);
    if (result.ok) assert.equal(result.value.lines[0].recommendedRetailPrice, null);
  });

  it("can't be below our selling price, negative or have more than 2 decimals", () => {
    const below = purchase([{ productId: MILK, quantity: "10", unitCost: "2000", recommendedUnitPrice: "2200", recommendedRetailPrice: "2100" }]);
    assert.equal(below.ok, false);
    if (!below.ok) assert.match(below.errors["lines.0.recommendedRetailPrice"][0], /can't be below your selling price \(2200\.00\)/);
    for (const bad of ["-1", "abc", "10.555"]) {
      const result = purchase([{ productId: MILK, quantity: "1", unitCost: "1", recommendedUnitPrice: "2", recommendedRetailPrice: bad }]);
      assert.equal(result.ok, false, bad);
    }
  });

  it("retailPriceOf: empty = not set; no selling price set = any retail price", () => {
    assert.deepEqual(retailPriceOf("", "2200.00"), { ok: true, value: null });
    assert.deepEqual(retailPriceOf(" 2500 ", "2200.00"), { ok: true, value: "2500.00" });
    assert.deepEqual(retailPriceOf("2200", "2200.00"), { ok: true, value: "2200.00" }); // equal is fine
    assert.deepEqual(retailPriceOf("150", "0.00"), { ok: true, value: "150.00" });
    assert.equal(retailPriceOf("2199.99", "2200.00").ok, false);
  });
});

describe("prices a delivery line starts with", () => {
  const last = { distributorPrice: "2150.00", retailPrice: "2450.00" };

  it("uses the batch's own selling and retail price", () => {
    assert.deepEqual(priceDefaults({ recommendedPrice: "2200.00", retailPrice: "2500.00" }, last), {
      selling: { price: "2200.00", from: "batch" },
      retail: { price: "2500.00", from: "batch" },
    });
  });

  it("each batch keeps its own retail price", () => {
    assert.equal(priceDefaults({ recommendedPrice: "2200", retailPrice: "2500" }, null).retail?.price, "2500.00");
    assert.equal(priceDefaults({ recommendedPrice: "2300", retailPrice: "2650" }, null).retail?.price, "2650.00");
  });

  it("older batches without a retail price fall back to the product's last delivery", () => {
    assert.deepEqual(priceDefaults({ recommendedPrice: "2200.00", retailPrice: null }, last).retail, { price: "2450.00", from: "last-delivery" });
    assert.deepEqual(priceDefaults({ recommendedPrice: "0.00", retailPrice: null }, last).selling, { price: "2150.00", from: "last-delivery" });
  });

  it("with nothing to go on, the owner types the price (nothing invented)", () => {
    assert.deepEqual(priceDefaults({ recommendedPrice: "0.00", retailPrice: null }, null), { selling: null, retail: null });
  });
});

describe("shop estimated margin and company figures", () => {
  it("margin = (retail - selling) x quantity; company profit and batch cost unchanged", () => {
    const f = allocationFigures({ quantity: "3", distributorPrice: "2200", retailPrice: "2500", unitCost: "2000" })!;
    assert.equal(toPlainString(f.shopProfit), "900.00"); // 3 x 300
    assert.equal(toPlainString(f.total), "6600.00");
    assert.equal(toPlainString(f.cost), "6000.00");
    assert.equal(toPlainString(f.profit), "600.00");
  });
  it("a delivery below our selling price is still allowed, with the existing warning", () => {
    assert.deepEqual(priceWarnings({ distributorPrice: "2200", retailPrice: "2100", unitCost: "2000", recommendedPrice: "2200" }), ["RETAIL_BELOW_DISTRIBUTOR"]);
  });
});

describe("delivery: 'use these prices for future deliveries from this batch'", () => {
  const BATCH = "0190a000-0000-7000-8000-00000000b001";
  const info: DeliveryBatchInfo = {
    id: BATCH,
    number: "B-0001",
    productId: MILK,
    status: "ACTIVE",
    available: "50.000",
    unitCost: "2000.0000",
    recommendedPrice: "2200.00",
    receivedDay: "2026-12-20",
    product: { nameEn: "Milk Powder", isActive: true, allowsDecimal: false },
  };
  const deliver = (line: Record<string, unknown>) => {
    const data = new FormData();
    const fields = {
      requestId: "0190a000-0000-7000-8000-00000000d001",
      shopId: "0190a000-0000-7000-8000-00000000a001",
      deliveryDate: "2026-12-25",
      amountReceived: "0",
      lines: JSON.stringify([{ batchId: BATCH, quantity: "2", distributorPrice: "2200", retailPrice: "2500", ...line }]),
    };
    for (const [k, v] of Object.entries(fields)) data.set(k, v);
    return validateDelivery(data, { today: "2026-12-25", shop: { isActive: true }, batches: new Map([[BATCH, info]]) });
  };

  it("is carried to the server only when ticked", () => {
    const plain = deliver({});
    const saving = deliver({ retailPrice: "2600", saveAsBatchPrices: true });
    assert.equal(plain.ok && plain.value.lines[0].saveAsBatchPrices, false);
    assert.equal(saving.ok && saving.value.lines[0].saveAsBatchPrices, true);
    assert.equal(saving.ok && saving.value.lines[0].retailPrice, "2600.00");
  });

  it("an edited retail price works for this delivery; saving it as the batch default needs retail >= selling", () => {
    const below = deliver({ retailPrice: "2100" });
    assert.equal(below.ok, true); // allowed on the delivery (warning only)
    const belowAsDefault = deliver({ retailPrice: "2100", saveAsBatchPrices: true });
    assert.equal(belowAsDefault.ok, false);
    if (!belowAsDefault.ok) assert.match(belowAsDefault.errors["lines.0.retailPrice"][0], /batch's prices.*can't be below your selling price/);
  });

  it("a forged saveAsBatchPrices value is treated as not ticked", () => {
    const forged = deliver({ saveAsBatchPrices: "yes" });
    assert.equal(forged.ok && forged.value.lines[0].saveAsBatchPrices, false);
  });
});
