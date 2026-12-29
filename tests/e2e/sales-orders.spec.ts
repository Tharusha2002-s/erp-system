import type { Locator, Page } from "@playwright/test";
import { formatMoney } from "../../lib/format";
import { INTEGRITY_CHECKS, runIntegrityChecks } from "../../lib/integrity/checks";
import { queryOne, withTestDb } from "./fixtures/db";
import { expect, login, test } from "./helpers";

/**
 * Two-stage shop orders (T132), end to end through the real forms, server
 * actions and database.
 *
 *  First visit: collect an order -> Pending delivery; no stock, sale, payment,
 *  receivable or cash moves; the order confirmation (A4 and thermal) says
 *  ORDER CONFIRMATION – NOT A SALES INVOICE and never shows a balance.
 *  Second visit: deliver it, changed (the owner's example: A 10 -> 8,
 *  C 8 -> 6, an extra D 2), with each payment scenario:
 *    A  owes 5,000 + delivery 10,000, pays 15,000 -> owes 0
 *    B  owes 5,000 + delivery 10,000, pays  8,000 -> owes 7,000
 *    C  owes 5,000 + delivery 10,000, pays      0 -> owes 15,000
 *  Rest kept pending / delivered later / order closed / cancelled / a voided
 *  delivery reopens its order. Runs after purchases / receiving (file name).
 *
 * Fixture (received stock, as the GRN workflow writes it; retail prices set):
 *   PUR-ORD-0001  Order Soap A 100 pcs @ 100 (retail 600)  B-ORD-001
 *                 Order Rice B 100 kg  @ 150 (retail 700)  B-ORD-002
 *                 Order Tea C  100 pcs @ 120 (retail 300)  B-ORD-003
 *                 Order Biscuit D 50 pcs @ 400 (retail 900) B-ORD-004
 *   Shops (each owed Rs. 5,000 before the ERP): Order Shop Alpha, Order Shop Beta, Order Shop Gamma
 */

const v = <T extends { filter(o: { visible: boolean }): T }>(locator: T) => locator.filter({ visible: true });
const rs = (value: string | number) => formatMoney(String(value));
const toast = (page: Page, text: string | RegExp) => page.locator("[data-sonner-toast]").filter({ hasText: text });
const ids: Record<string, string> = {};
const numbers = new Set<string>();

async function row<T extends Record<string, unknown>>(sql: string, params: unknown[] = []) {
  return (await queryOne<T>(sql, params))!;
}
const remaining = async (batch: string) => (await row<{ r: string }>("SELECT remaining_quantity::text AS r FROM stock_batches WHERE batch_number = $1", [batch])).r;
const stock = async () => ({ a: await remaining("B-ORD-001"), b: await remaining("B-ORD-002"), c: await remaining("B-ORD-003"), d: await remaining("B-ORD-004") });
/** What a shop owes, from its records (invoices and balance increases, less payments). */
const owes = async (shopId: string) =>
  (await row<{ o: string }>(
    `SELECT ((SELECT COALESCE(sum(total_amount - paid_amount - adjusted_amount), 0) FROM deliveries WHERE shop_id = $1 AND status = 'POSTED')
           + (SELECT COALESCE(sum(amount - paid_amount - adjusted_amount), 0) FROM shop_balance_adjustments WHERE shop_id = $1 AND direction = 'INCREASE' AND type <> 'REVERSAL'
                AND NOT EXISTS (SELECT 1 FROM shop_balance_adjustments r WHERE r.reversal_of_id = shop_balance_adjustments.id)))::numeric(14,2)::text AS o`,
    [shopId],
  )).o;
/** Everything that an order must never touch. */
const world = () =>
  row<{ deliveries: number; payments: number; cashbook: number; movements: number; cash: string }>(
    `SELECT (SELECT count(*)::int FROM deliveries) AS deliveries, (SELECT count(*)::int FROM customer_payments) AS payments,
            (SELECT count(*)::int FROM cashbook_entries) AS cashbook, (SELECT count(*)::int FROM stock_movements) AS movements,
            (SELECT COALESCE(sum(CASE WHEN direction = 'IN' THEN amount ELSE -amount END), 0)::numeric(14,2)::text FROM cashbook_entries) AS cash`,
  );
const order = (id: string) => row<{ number: string; status: string; total: string }>("SELECT order_number AS number, status::text AS status, expected_total::text AS total FROM shop_orders WHERE id = $1", [id]);
const invoice = (id: string) =>
  row<{ number: string; total: string; paid: string; payment: string; order: string | null; previous: string | null; received: string | null }>(
    `SELECT d.invoice_number AS number, d.total_amount::text AS total, d.paid_amount::text AS paid, d.payment_status::text AS payment,
            o.order_number AS order, d.previous_balance::text AS previous, d.received_at_delivery::text AS received
     FROM deliveries d LEFT JOIN shop_orders o ON o.id = d.order_id WHERE d.id = $1`,
    [id],
  );

// ------------------------------------------------------------- form helpers ---

async function chooseShop(page: Page, name: string) {
  await v(page.getByRole("combobox", { name: "Search shops" })).fill(name);
  await v(page.getByRole("option", { name: new RegExp(name) })).first().click();
}

/** Collects an order through the real form; returns its id. */
async function collect(page: Page, shop: string, lines: { product: string; quantity: string; price: string }[]) {
  await page.goto("/orders/new");
  await chooseShop(page, shop);
  await expect(v(page.getByTestId("order-shop"))).toContainText(shop);
  for (const line of lines) {
    await v(page.getByRole("combobox", { name: "Search products to order" })).fill(line.product);
    await v(page.getByRole("option", { name: new RegExp(line.product) })).first().click();
    const row = v(page.getByTestId("order-line")).filter({ hasText: line.product });
    await row.getByLabel(/^Quantity/).fill(line.quantity);
    await row.getByLabel("Selling price / unit").fill(line.price);
  }
  await v(page.getByRole("button", { name: "Review order" })).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Confirm order" }).click();
  await expect(page).toHaveURL(/\/orders\/[0-9a-f-]{36}(\?|$)/, { timeout: 30_000 });
  await expect(toast(page, "Order saved as Pending delivery")).toBeVisible();
  const id = page.url().match(/orders\/([0-9a-f-]{36})/)![1];
  numbers.add((await order(id)).number);
  return id;
}

const productGroup = (page: Page, name: string) => v(page.getByTestId("delivery-product")).filter({ hasText: name });
const batchRow = (page: Page, product: string, batch: string) => productGroup(page, product).getByTestId("delivery-batch").filter({ hasText: batch });

async function addProduct(page: Page, name: string): Promise<Locator> {
  await v(page.getByRole("combobox", { name: "Search products to deliver" })).fill(name);
  await v(page.getByRole("option", { name: new RegExp(name) })).first().click();
  const group = productGroup(page, name);
  await expect(group.getByTestId("delivery-batch").first()).toBeVisible();
  return group;
}

/** Reviews and confirms the delivery on the form; returns the new invoice's id. */
async function confirmDelivery(page: Page, received: string) {
  await v(page.getByLabel("Amount received now")).fill(received);
  await v(page.getByRole("button", { name: "Review delivery" })).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Confirm delivery" }).click();
  await expect(page).toHaveURL(/\/deliveries\/[0-9a-f-]{36}(\?|$)/, { timeout: 30_000 });
  const id = page.url().match(/deliveries\/([0-9a-f-]{36})/)![1];
  numbers.add((await invoice(id)).number);
  return id;
}

// ------------------------------------------------------------------ fixture ---

test.describe.configure({ mode: "serial", timeout: 180_000 });

test.beforeAll(async () => {
  await withTestDb(async (client) => {
    const one = async (sql: string, params: unknown[] = []) => (await client.query<{ id: string }>(sql, params)).rows[0].id;
    const owner = await one("SELECT id FROM users LIMIT 1");
    const pcs = await one("SELECT id FROM units WHERE symbol = 'pcs'");
    const kg = await one("SELECT id FROM units WHERE symbol = 'kg'");
    const supplier = await one("INSERT INTO suppliers (id, name, updated_at) VALUES (gen_random_uuid(), 'Order Test Supplier', now()) RETURNING id");
    const product = (name: string, sku: string, unit: string) =>
      one("INSERT INTO products (id, product_name_en, sku, unit_id, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, now()) RETURNING id", [name, sku, unit]);
    const products = {
      a: await product("Order Soap A", "ORD-A", pcs),
      b: await product("Order Rice B", "ORD-B", kg),
      c: await product("Order Tea C", "ORD-C", pcs),
      d: await product("Order Biscuit D", "ORD-D", pcs),
    };
    for (const [key, name] of [
      ["alpha", "Order Shop Alpha"],
      ["beta", "Order Shop Beta"],
      ["gamma", "Order Shop Gamma"],
    ] as const) {
      ids[key] = await one("INSERT INTO shops (id, name, owner_name, phone, city, updated_at) VALUES (gen_random_uuid(), $1, 'Owner', '071 000 0000', 'Kandy', now()) RETURNING id", [name]);
      // Owed before the ERP (T124 opening balance): Rs. 5,000.
      await client.query(
        "INSERT INTO shop_balance_adjustments (id, adjustment_number, shop_id, shop_name_snapshot, adjustment_date, direction, type, amount, balance_before, balance_after, reason, created_by_id, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, CURRENT_DATE - 10, 'INCREASE', 'OPENING_BALANCE', 5000, 0, 5000, 'Owed before the ERP', $4, now())",
        [`SBA-ORD-${key === "alpha" ? 1 : key === "beta" ? 2 : 3}`, ids[key], name, owner],
      );
    }
    const purchase = await one(
      "INSERT INTO purchases (id, purchase_number, supplier_id, purchase_date, total_amount, status, payment_status, created_by_id, updated_at) VALUES (gen_random_uuid(), 'PUR-ORD-0001', $1, CURRENT_DATE - 2, 57000, 'RECEIVED', 'UNPAID', $2, now()) RETURNING id",
      [supplier, owner],
    );
    const grn = await one(
      "INSERT INTO goods_received_notes (id, grn_number, purchase_id, supplier_id, received_at, received_by_id, status, confirmed_at, updated_at) VALUES (gen_random_uuid(), 'GRN-ORD-0001', $1, $2, now() - interval '1 day', $3, 'CONFIRMED', now() - interval '1 day', now()) RETURNING id",
      [purchase, supplier, owner],
    );
    let lineNo = 0;
    for (const [productId, name, unitName, qty, cost, retail, batchNumber] of [
      [products.a, "Order Soap A", "Piece", "100", "100.0000", "600.00", "B-ORD-001"],
      [products.b, "Order Rice B", "Kilogram", "100", "150.0000", "700.00", "B-ORD-002"],
      [products.c, "Order Tea C", "Piece", "100", "120.0000", "300.00", "B-ORD-003"],
      [products.d, "Order Biscuit D", "Piece", "50", "400.0000", "900.00", "B-ORD-004"],
    ]) {
      lineNo++;
      const lineTotal = (Number(qty) * Number(cost)).toFixed(2);
      const purchaseLine = await one(
        "INSERT INTO purchase_lines (id, purchase_id, line_no, product_id, quantity, received_quantity, unit_cost, recommended_unit_price, line_total, product_name_en_snapshot, unit_name_snapshot) VALUES (gen_random_uuid(), $1, $2, $3, $4, $4, $5, 0, $6, $7, $8) RETURNING id",
        [purchase, lineNo, productId, qty, cost, lineTotal, name, unitName],
      );
      const batch = await one(
        "INSERT INTO stock_batches (id, batch_number, purchase_line_id, product_id, supplier_id, unit_cost, recommended_unit_price, recommended_retail_price, initial_quantity, remaining_quantity, status, first_received_at, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, 0, $6, $7, $7, 'ACTIVE', now() - interval '1 day', now()) RETURNING id",
        [batchNumber, purchaseLine, productId, supplier, cost, retail, qty],
      );
      const grnLine = await one(
        "INSERT INTO grn_lines (id, grn_id, line_no, purchase_line_id, batch_id, product_id, product_name_en_snapshot, unit_name_snapshot, quantity_expected, quantity_received, quantity_accepted, unit_cost, accepted_value) VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6, $7, $8, $8, $8, $9, $10) RETURNING id",
        [grn, lineNo, purchaseLine, batch, productId, name, unitName, qty, cost, lineTotal],
      );
      await client.query(
        "INSERT INTO stock_movements (id, batch_id, product_id, movement_type, quantity_change, balance_after, movement_date, grn_line_id, reason, created_by_id) VALUES (gen_random_uuid(), $1, $2, 'GRN_RECEIPT', $3, $3, ((now() - interval '1 day') AT TIME ZONE 'Asia/Colombo')::date, $4, 'fixture receipt', $5)",
        [batch, productId, qty, grnLine, owner],
      );
    }
  });
});

const ORDER_LINES = [
  { product: "Order Soap A", quantity: "10", price: "450" }, // 4,500 (no line equals the Rs. 5,000 the shops owe)
  { product: "Order Rice B", quantity: "5", price: "700" }, // 3,500
  { product: "Order Tea C", quantity: "8", price: "250" }, // 2,000
];

// ------------------------------------------------------------------- tests ---

test.describe("two-stage shop orders (T132)", () => {
  test("first visit: the order is saved as Pending delivery; no stock, sale, payment, balance or cash moves", async ({ page }) => {
    await login(page);
    const before = { world: await world(), stock: await stock(), owes: await owes(ids.alpha) };
    await page.goto("/orders/new");
    await chooseShop(page, "Order Shop Alpha");
    await expect(v(page.getByTestId("order-shop-outstanding"))).toHaveText(rs(5000)); // shown, for reference only
    ids.order1 = await collect(page, "Order Shop Alpha", ORDER_LINES);
    expect(await order(ids.order1)).toMatchObject({ status: "PENDING", total: "10000.00" });
    await expect(v(page.getByTestId("order-payment"))).toHaveText("Not paid – awaiting delivery");
    await expect(v(page.getByTestId("order-detail-total"))).toHaveText(rs(10000));
    await expect(v(page.getByTestId("order-detail-remaining"))).toHaveText(["10", "5", "8"]);
    expect(await world()).toEqual(before.world); // no invoice, payment, cash entry or stock movement
    expect(await stock()).toEqual(before.stock);
    expect(await owes(ids.alpha)).toBe(before.owes); // still only the Rs. 5,000 from before

    // Pending orders: listed apart from what shops owe.
    await page.goto("/orders");
    await expect(v(page.getByTestId("order-row")).filter({ hasText: (await order(ids.order1)).number })).toContainText("Pending delivery");
    await page.goto(`/shops/${ids.alpha}`);
    await expect(v(page.getByTestId("shop-open-order"))).toHaveCount(1);
    await expect(v(page.getByTestId("shop-open-orders"))).toContainText("not owed until delivered");
    await page.goto("/dashboard");
    await expect(v(page.getByTestId("kpi-pending-orders"))).toContainText("not owed until delivered");
  });

  test("the order confirmation (A4 and thermal) says it is not a sales invoice and never shows a balance or payment", async ({ page }) => {
    await login(page);
    const number = (await order(ids.order1)).number;
    await page.goto(`/orders/${ids.order1}/confirmation`);
    const doc = v(page.getByTestId("order-confirmation"));
    await expect(doc).toContainText("ORDER CONFIRMATION – NOT A SALES INVOICE");
    await expect(doc.getByTestId("order-number")).toHaveText(number);
    await expect(doc.getByTestId("order-shop")).toHaveText("Order Shop Alpha");
    await expect(doc.getByTestId("order-line")).toHaveCount(3);
    await expect(doc.getByTestId("order-total")).toHaveText(rs(10000));
    for (const forbidden of [rs(5000), "Outstanding", "outstanding", "Amount paid", "Payment received", "Balance"]) await expect(doc).not.toContainText(forbidden);

    await page.goto(`/orders/${ids.order1}/receipt`);
    const receipt = v(page.getByTestId("thermal-receipt"));
    await expect(receipt.getByTestId("receipt-title")).toContainText("ORDER CONFIRMATION");
    await expect(receipt.getByTestId("receipt-title")).toContainText("NOT A SALES INVOICE");
    await expect(receipt.getByTestId("receipt-number")).toHaveText(number);
    await expect(receipt.getByTestId("receipt-total")).toHaveText(rs(10000));
    for (const id of ["receipt-paid", "receipt-outstanding", "receipt-payment-status", "receipt-balance", "receipt-summary", "receipt-shop-margin"]) await expect(receipt.getByTestId(id)).toHaveCount(0);
    await expect(receipt).not.toContainText(rs(5000));
    // The page never even sends the shop's balance to the browser.
    expect(await (await page.request.get(`/orders/${ids.order1}/confirmation`)).text()).not.toContain("5,000.00");
  });

  test("second visit, scenario A: delivered with changes (A 8, C 6, extra D 2); pays 15,000 -> owed 0; the rest stays pending", async ({ page }) => {
    await login(page);
    const before = { stock: await stock(), cash: (await world()).cash };
    // Choosing the shop on a new delivery shows its pending order.
    await page.goto("/deliveries/new");
    await chooseShop(page, "Order Shop Alpha");
    await expect(v(page.getByTestId("shop-pending-order"))).toHaveCount(1);
    await v(page.getByTestId("shop-pending-order")).getByRole("link", { name: "Deliver this order" }).click();
    await expect(page).toHaveURL(new RegExp(`/deliveries/new\\?order=${ids.order1}$`));
    const banner = v(page.getByTestId("order-banner"));
    await expect(banner).toBeVisible();
    // Pre-filled on the oldest batch with stock, at the order's prices; the shop is fixed.
    await expect(batchRow(page, "Order Soap A", "B-ORD-001").getByLabel(/^Quantity/)).toHaveValue("10.000");
    await expect(batchRow(page, "Order Soap A", "B-ORD-001").getByLabel("Your price / unit")).toHaveValue("450.00");
    await expect(v(page.getByTestId("shop-locked"))).toBeVisible();
    await expect(v(page.getByTestId("delivery-previous"))).toHaveText(rs(5000));

    // The actual delivery.
    await batchRow(page, "Order Soap A", "B-ORD-001").getByLabel(/^Quantity/).fill("8");
    await batchRow(page, "Order Tea C", "B-ORD-003").getByLabel(/^Quantity/).fill("6");
    const d = await addProduct(page, "Order Biscuit D");
    const batchD = d.getByTestId("delivery-batch").filter({ hasText: "B-ORD-004" });
    await batchD.getByRole("checkbox", { name: /Deliver from batch B-ORD-004\b/ }).check();
    await batchD.getByLabel(/^Quantity/).fill("2");
    await batchD.getByLabel("Your price / unit").fill("700");
    await expect(v(page.getByTestId("delivery-total"))).toHaveText(rs(10000)); // 3,600 + 3,500 + 1,500 + 1,400
    await expect(v(page.getByTestId("order-progress-left"))).toHaveText(["2", "0", "2"]);
    await expect(v(page.getByTestId("order-after"))).toBeVisible();
    await expect(page.getByRole("radio", { name: /^Keep it pending/ })).toBeChecked();
    await v(page.getByLabel("Amount received now")).fill("15000");
    await expect(v(page.getByTestId("delivery-payable"))).toHaveText(rs(15000));
    await expect(v(page.getByTestId("delivery-owes-after"))).toHaveText(rs(0));
    ids.deliveryA = await confirmDelivery(page, "15000");

    // The sale uses what was delivered; the order keeps what was ordered.
    expect(await invoice(ids.deliveryA)).toMatchObject({ total: "10000.00", paid: "10000.00", payment: "PAID", order: (await order(ids.order1)).number, previous: "5000.00", received: "15000.00" });
    expect(await order(ids.order1)).toMatchObject({ status: "PARTIALLY_DELIVERED", total: "10000.00" });
    expect(await stock()).toEqual({ a: "92.000", b: "95.000", c: "94.000", d: "48.000" }); // only what was delivered
    expect(await owes(ids.alpha)).toBe("0.00"); // the Rs. 5,000 from before is settled too
    const receipt = await row<{ n: number; amount: string; allocations: string }>(
      `SELECT count(*)::int AS n, max(p.amount)::text AS amount, string_agg(a.amount::text, ',' ORDER BY a.amount DESC) AS allocations
       FROM customer_payments p JOIN customer_payment_allocations a ON a.payment_id = p.id
       WHERE p.shop_id = $1 AND p.status = 'POSTED'`,
      [ids.alpha],
    );
    expect(receipt).toEqual({ n: 2, amount: "15000.00", allocations: "10000.00,5000.00" }); // one receipt: this invoice, then the old balance
    expect(Number((await world()).cash) - Number(before.cash)).toBe(15000); // one money-in entry, counted once
    await expect(v(page.getByTestId("delivery-order"))).toHaveText((await order(ids.order1)).number);

    // The printed payment summary.
    await page.goto(`/deliveries/${ids.deliveryA}/receipt`);
    const r = v(page.getByTestId("thermal-receipt"));
    await expect(r.getByTestId("receipt-summary-previous")).toHaveText(rs(5000));
    await expect(r.getByTestId("receipt-summary-total")).toHaveText(rs(10000));
    await expect(r.getByTestId("receipt-summary-payable")).toHaveText(rs(15000));
    await expect(r.getByTestId("receipt-summary-received")).toHaveText(rs(15000));
    await expect(r.getByTestId("receipt-summary-unpaid")).toHaveText(rs(0));
    await expect(r.getByTestId("receipt-summary-final")).toHaveText(rs(0));
    await page.goto(`/deliveries/${ids.deliveryA}/invoice`);
    await expect(v(page.getByTestId("invoice-summary-final"))).toHaveText(rs(0));
    await expect(v(page.getByTestId("invoice-order"))).toHaveText((await order(ids.order1)).number);

    // The order shows ordered, delivered and still to deliver.
    await page.goto(`/orders/${ids.order1}`);
    await expect(v(page.getByTestId("order-detail-delivered"))).toHaveText(["8", "5", "6"]);
    await expect(v(page.getByTestId("order-detail-remaining"))).toHaveText(["2", "0", "2"]);
    await expect(v(page.getByTestId("order-delivery"))).toContainText("1 product not on the order");
  });

  test("the rest is delivered on a later visit without payment; the order is Delivered", async ({ page }) => {
    await login(page);
    await page.goto(`/orders/${ids.order1}`);
    await v(page.getByTestId("order-deliver")).click();
    await expect(batchRow(page, "Order Soap A", "B-ORD-001").getByLabel(/^Quantity/)).toHaveValue("2.000"); // only what is left
    await expect(productGroup(page, "Order Rice B")).toHaveCount(0); // fully delivered already
    await expect(v(page.getByTestId("order-after"))).toHaveCount(0); // nothing short this time
    ids.deliveryA2 = await confirmDelivery(page, "0");
    expect(await invoice(ids.deliveryA2)).toMatchObject({ total: "1400.00", paid: "0.00", payment: "UNPAID", previous: "0.00", received: "0.00" }); // 2 x 450 + 2 x 250
    expect(await order(ids.order1)).toMatchObject({ status: "DELIVERED" });
    expect(await owes(ids.alpha)).toBe("1400.00");
    await page.goto(`/deliveries/new?order=${ids.order1}`);
    await expect(v(page.getByTestId("order-not-deliverable"))).toBeVisible(); // never delivered twice
  });

  test("scenario B: owes 5,000 + delivery 10,000, pays 8,000 -> 2,000 unpaid on it, owes 7,000", async ({ page }) => {
    await login(page);
    const id = await collect(page, "Order Shop Beta", ORDER_LINES);
    await page.goto(`/deliveries/new?order=${id}`);
    await expect(v(page.getByTestId("delivery-total"))).toHaveText(rs(10000));
    await v(page.getByLabel("Amount received now")).fill("15000.01");
    await v(page.getByRole("button", { name: "Review delivery" })).click();
    await expect(v(page.getByRole("alert")).first()).toContainText("can't be more than the shop owes with this delivery"); // no advance payments
    ids.deliveryB = await confirmDelivery(page, "8000");
    expect(await invoice(ids.deliveryB)).toMatchObject({ total: "10000.00", paid: "8000.00", payment: "PARTIALLY_PAID", previous: "5000.00", received: "8000.00" });
    expect(await order(id)).toMatchObject({ status: "DELIVERED" });
    expect(await owes(ids.beta)).toBe("7000.00");
    await page.goto(`/deliveries/${ids.deliveryB}/receipt`);
    const r = v(page.getByTestId("thermal-receipt"));
    await expect(r.getByTestId("receipt-summary-payable")).toHaveText(rs(15000));
    await expect(r.getByTestId("receipt-summary-received")).toHaveText(rs(8000));
    await expect(r.getByTestId("receipt-summary-unpaid")).toHaveText(rs(2000));
    await expect(r.getByTestId("receipt-summary-final")).toHaveText(rs(7000));
  });

  test("scenario C: no payment -> owes 15,000; voiding the delivery puts the order back to Pending", async ({ page }) => {
    await login(page);
    const before = await world();
    const id = await collect(page, "Order Shop Gamma", ORDER_LINES);
    await page.goto(`/deliveries/new?order=${id}`);
    ids.deliveryC = await confirmDelivery(page, "0");
    expect(await invoice(ids.deliveryC)).toMatchObject({ total: "10000.00", paid: "0.00", payment: "UNPAID", previous: "5000.00", received: "0.00" });
    expect(await owes(ids.gamma)).toBe("15000.00");
    expect((await world()).payments).toBe(before.payments); // no payment, no cash
    expect((await world()).cash).toBe(before.cash);
    await page.goto(`/deliveries/${ids.deliveryC}/receipt`);
    await expect(v(page.getByTestId("receipt-summary-final"))).toHaveText(rs(15000));

    // Void the delivery: its stock goes back and the order waits again.
    const stockBefore = await stock();
    await page.goto(`/deliveries/${ids.deliveryC}`);
    await v(page.getByRole("button", { name: "Void delivery" })).click();
    await page.getByRole("dialog").getByLabel("Reason").fill("Delivered to the wrong shop");
    await page.getByRole("dialog").getByRole("button", { name: "Void delivery" }).click();
    await expect(toast(page, /voided/)).toBeVisible();
    expect(await order(id)).toMatchObject({ status: "PENDING" });
    expect(await owes(ids.gamma)).toBe("5000.00");
    expect(Number((await stock()).a)).toBe(Number(stockBefore.a) + 10);
    ids.gammaOrder = id;
  });

  test("short delivery closed on the spot; a pending order cancelled; neither can be delivered again", async ({ page }) => {
    await login(page);
    // Close the order at delivery: the rest is not needed.
    await page.goto(`/deliveries/new?order=${ids.gammaOrder}`);
    await batchRow(page, "Order Soap A", "B-ORD-001").getByLabel(/^Quantity/).fill("4");
    await page.getByRole("radio", { name: /^Close the order/ }).check();
    await v(page.getByLabel("Amount received now")).fill("0");
    await v(page.getByRole("button", { name: "Review delivery" })).click();
    await expect(page.getByRole("alertdialog").getByTestId("review-order-after")).toHaveText("Order closed");
    await page.getByRole("alertdialog").getByRole("button", { name: "Confirm delivery" }).click();
    await expect(page).toHaveURL(/\/deliveries\/[0-9a-f-]{36}(\?|$)/, { timeout: 30_000 });
    numbers.add((await invoice(page.url().match(/deliveries\/([0-9a-f-]{36})/)![1])).number);
    expect(await order(ids.gammaOrder)).toMatchObject({ status: "DELIVERED" });
    await page.goto(`/orders/${ids.gammaOrder}`);
    await expect(v(page.getByTestId("order-closed"))).toContainText("The rest is not needed");
    await expect(v(page.getByTestId("order-detail-remaining")).first()).toHaveText("6");

    // Cancel a pending order: kept, marked Cancelled; nothing else changes.
    const before = await world();
    const id = await collect(page, "Order Shop Beta", [{ product: "Order Tea C", quantity: "3", price: "250" }]);
    await v(page.getByRole("button", { name: "Cancel order" })).click();
    await page.getByRole("dialog").getByLabel("Reason").fill("Shop changed its mind");
    await page.getByRole("dialog").getByRole("button", { name: "Cancel order" }).click();
    await expect(toast(page, /cancelled/)).toBeVisible();
    expect(await order(id)).toMatchObject({ status: "CANCELLED" });
    expect(await world()).toEqual(before);
    await page.goto(`/deliveries/new?order=${id}`);
    await expect(v(page.getByTestId("order-not-deliverable"))).toBeVisible();
  });

  test("the database keeps orders as collected, and every integrity rule holds", async ({ page }) => {
    await login(page);
    const refused = (sql: string) =>
      withTestDb(async (client) => {
        try {
          await client.query(sql);
          return "accepted";
        } catch (error) {
          return error instanceof Error ? error.message : String(error);
        }
      });
    expect(await refused(`UPDATE shop_order_lines SET quantity = 1 WHERE order_id = '${ids.order1}'`)).toMatch(/append-only/);
    expect(await refused(`UPDATE shop_orders SET expected_total = 1 WHERE id = '${ids.order1}'`)).toMatch(/only its status changes/);
    expect(await refused(`DELETE FROM shop_orders WHERE id = '${ids.order1}'`)).toMatch(/never deleted/);
    expect(await refused(`UPDATE deliveries SET previous_balance = 0 WHERE id = '${ids.deliveryA}'`)).toMatch(/set when it is saved/);

    const results = await withTestDb((client) => runIntegrityChecks((sql) => client.query(sql)));
    expect(results).toHaveLength(INTEGRITY_CHECKS.length);
    const broken = results.flatMap(({ check, violations }) => violations.filter((r) => Object.values(r).some((value) => numbers.has(String(value)))).map((r) => ({ id: check.id, r })));
    expect(broken).toEqual([]);
    for (const id of ["O1", "O2", "O3"]) expect(results.find((r) => r.check.id === id)!.violations).toEqual([]);
  });
});
