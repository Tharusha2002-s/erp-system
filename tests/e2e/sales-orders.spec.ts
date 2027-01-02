import type { Locator, Page } from "@playwright/test";
import { formatMoney } from "../../lib/format";
import { INTEGRITY_CHECKS, runIntegrityChecks } from "../../lib/integrity/checks";
import { calendarDateIn } from "../../lib/time";
import { queryOne, withTestDb } from "./fixtures/db";
import { expect, login, test } from "./helpers";

/**
 * Collect order, then deliver (T134; T135, owner's decision 2 Jan 2027: the
 * sale is recorded on delivery), end to end through the real forms, server
 * actions and database.
 *
 *  First visit: collect an order from exact batches. It is NOT a sale: its
 *  quantities are only reserved in their batches (no stock taken); no sales,
 *  profit, shop balance or payment. Other orders can't use the reserved stock.
 *  ORDER CONFIRMATION – PENDING DELIVERY prints per batch, never a balance,
 *  payment or cost (the owner's internal copy adds costs and profit).
 *  Before delivery: changes move the reservations (quantity down, batch moved,
 *  product added), history kept, still no sale; cancelling ends the
 *  reservation and records nothing.
 *  Second visit: complete the delivery with full / part / no payment: the
 *  stock is taken once, the sale and its profit count on the delivery day,
 *  the order joins the shop's balance, the money pays it first, then the
 *  older items. A second completion changes nothing.
 *
 * Fixture (received stock, as the GRN workflow writes it; retail prices set):
 *   PUR-ORD-0001  Order Soap A  100 pcs @ 750 (retail 1,000)  B-ORD-001
 *                 Order Soap A   50 pcs @ 700 (retail 1,000)  B-ORD-002
 *                 Order Rice B  100 kg  @ 150 (retail 900)    B-ORD-003
 *                 Order Tea C   100 pcs @ 70  (retail 120)    B-ORD-004
 *   Shops (each owed Rs. 5,000 before the ERP): Order Shop Alpha, Order Shop Beta, Order Shop Gamma
 */

const v = <T extends { filter(o: { visible: boolean }): T }>(locator: T) => locator.filter({ visible: true });
const rs = (value: string | number) => formatMoney(String(value));
const toast = (page: Page, text: string | RegExp) => page.locator("[data-sonner-toast]").filter({ hasText: text });
const TODAY = calendarDateIn("Asia/Colombo");
const ids: Record<string, string> = {};
const numbers = new Set<string>();

async function row<T extends Record<string, unknown>>(sql: string, params: unknown[] = []) {
  return (await queryOne<T>(sql, params))!;
}
const remaining = async (batch: string) => (await row<{ r: string }>("SELECT remaining_quantity::text AS r FROM stock_batches WHERE batch_number = $1", [batch])).r;
const stock = async () => ({ a1: await remaining("B-ORD-001"), a2: await remaining("B-ORD-002"), b: await remaining("B-ORD-003"), c: await remaining("B-ORD-004") });
/** What a shop owes, from its records: delivered invoices and balance increases, less payments. */
const owes = async (shopId: string) =>
  (await row<{ o: string }>(
    `SELECT ((SELECT COALESCE(sum(total_amount - paid_amount - adjusted_amount), 0) FROM deliveries WHERE shop_id = $1 AND status = 'POSTED' AND fulfilment_status = 'DELIVERED')
           + (SELECT COALESCE(sum(amount - paid_amount - adjusted_amount), 0) FROM shop_balance_adjustments WHERE shop_id = $1 AND direction = 'INCREASE' AND type <> 'REVERSAL'
                AND NOT EXISTS (SELECT 1 FROM shop_balance_adjustments r WHERE r.reversal_of_id = shop_balance_adjustments.id)))::numeric(14,2)::text AS o`,
    [shopId],
  )).o;
/** Money records an order must not touch before delivery. */
const money = () =>
  row<{ payments: number; cashbook: number; cash: string }>(
    `SELECT (SELECT count(*)::int FROM customer_payments) AS payments, (SELECT count(*)::int FROM cashbook_entries) AS cashbook,
            (SELECT COALESCE(sum(CASE WHEN direction = 'IN' THEN amount ELSE -amount END), 0)::numeric(14,2)::text FROM cashbook_entries) AS cash`,
  );
const sale = (id: string) =>
  row<{
    order: string;
    number: string;
    fulfilment: string;
    status: string;
    revision: number;
    total: string;
    cogs: string;
    paid: string;
    payment: string;
    previous: string | null;
    received: string | null;
    delivered: string | null;
    current: number;
    replaced: number;
  }>(
    `SELECT d.order_number AS order, d.invoice_number AS number, d.fulfilment_status::text AS fulfilment, d.status::text AS status, d.revision,
            d.total_amount::text AS total, d.cogs_amount::text AS cogs, d.paid_amount::text AS paid, d.payment_status::text AS payment,
            d.previous_balance::text AS previous, d.received_at_delivery::text AS received, d.delivered_on::text AS delivered,
            (SELECT count(*)::int FROM delivery_lines l WHERE l.delivery_id = d.id AND l.replaced_at IS NULL) AS current,
            (SELECT count(*)::int FROM delivery_lines l WHERE l.delivery_id = d.id AND l.replaced_at IS NOT NULL) AS replaced
     FROM deliveries d WHERE d.id = $1`,
    [id],
  );
/** A shop's sales and profit today: delivered orders only, on their delivery date (T135). */
const todaysSales = async (shopId: string) => {
  const r = await row<{ sales: string; profit: string }>(
    `SELECT COALESCE(sum(total_amount), 0)::numeric(14,2)::text AS sales, COALESCE(sum(total_amount - cogs_amount), 0)::numeric(14,2)::text AS profit
     FROM deliveries WHERE shop_id = $1 AND status = 'POSTED' AND fulfilment_status = 'DELIVERED' AND delivery_date = $2::date`,
    [shopId, TODAY],
  );
  return r;
};
/** What orders waiting for delivery reserve, per batch of this spec. */
const reservedStock = async () => {
  const rows = (
    await withTestDb((c) =>
      c.query<{ batch: string; r: string }>(
        `SELECT b.batch_number AS batch, sum(l.quantity)::numeric(14,3)::text AS r FROM delivery_lines l JOIN deliveries d ON d.id = l.delivery_id JOIN stock_batches b ON b.id = l.batch_id
         WHERE b.batch_number LIKE 'B-ORD-%' AND l.replaced_at IS NULL AND d.status = 'POSTED' AND d.fulfilment_status = 'PENDING_DELIVERY' GROUP BY b.batch_number`,
      ),
    )
  ).rows;
  const of = (batch: string) => rows.find((r) => r.batch === batch)?.r ?? "0.000";
  return { a1: of("B-ORD-001"), a2: of("B-ORD-002"), b: of("B-ORD-003"), c: of("B-ORD-004") };
};
const NO_SALES = { sales: "0.00", profit: "0.00" };

// ------------------------------------------------------------- form helpers ---

const productGroup = (page: Page, name: string) => v(page.getByTestId("delivery-product")).filter({ hasText: name });
const batchRow = (page: Page, product: string, batch: string) => productGroup(page, product).getByTestId("delivery-batch").filter({ hasText: batch });

async function chooseShop(page: Page, name: string) {
  await v(page.getByRole("combobox", { name: "Search shops" })).fill(name);
  await v(page.getByRole("option", { name: new RegExp(name) })).first().click();
  await expect(v(page.getByTestId("delivery-shop"))).toContainText(name);
}

async function addProduct(page: Page, name: string): Promise<Locator> {
  await v(page.getByRole("combobox", { name: "Search products" })).fill(name);
  await v(page.getByRole("option", { name: new RegExp(name) })).first().click();
  const group = productGroup(page, name);
  await expect(group.getByTestId("delivery-batch").first()).toBeVisible();
  return group;
}

type Line = { product: string; batch: string; quantity: string; price: string; retail: string };

async function allocate(page: Page, a: Line) {
  const batch = batchRow(page, a.product, a.batch);
  await batch.getByRole("checkbox", { name: new RegExp(`Take from batch ${a.batch}\\b`) }).check();
  await batch.getByLabel(/^Quantity/).fill(a.quantity);
  await batch.getByLabel("Your price / unit").fill(a.price);
  await batch.getByLabel("Shop retail price / unit").fill(a.retail);
  return batch;
}

/** Collects an order through the real form; returns its id. */
async function collect(page: Page, shop: string, lines: Line[]) {
  await page.goto("/orders/new");
  await chooseShop(page, shop);
  for (const line of lines) {
    if ((await productGroup(page, line.product).count()) === 0) await addProduct(page, line.product);
    await allocate(page, line);
  }
  await v(page.getByRole("button", { name: "Review order" })).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Save order" }).click();
  await expect(page).toHaveURL(/\/deliveries\/[0-9a-f-]{36}(\?|$)/, { timeout: 30_000 });
  await expect(toast(page, "Order saved: pending delivery.")).toBeVisible();
  const id = page.url().match(/deliveries\/([0-9a-f-]{36})/)![1];
  const s = await sale(id);
  numbers.add(s.order);
  numbers.add(s.number);
  return id;
}

/** On an order's edit page: fills the payment collection and clicks Complete delivery, then confirms. */
async function complete(page: Page, received: string | "full", method?: string) {
  const section = v(page.getByTestId("payment-collection"));
  if (received === "full") await section.getByRole("button", { name: "Full payment" }).click();
  else await section.getByLabel("Payment received").fill(received);
  if (method) await section.getByLabel("Payment method").selectOption({ label: method });
  await section.getByTestId("complete-delivery").click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Complete delivery" }).click();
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
    const products = { a: await product("Order Soap A", "ORD-A", pcs), b: await product("Order Rice B", "ORD-B", kg), c: await product("Order Tea C", "ORD-C", pcs) };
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
      "INSERT INTO purchases (id, purchase_number, supplier_id, purchase_date, total_amount, status, payment_status, created_by_id, updated_at) VALUES (gen_random_uuid(), 'PUR-ORD-0001', $1, CURRENT_DATE - 2, 132000, 'RECEIVED', 'UNPAID', $2, now()) RETURNING id",
      [supplier, owner],
    );
    const grn = await one(
      "INSERT INTO goods_received_notes (id, grn_number, purchase_id, supplier_id, received_at, received_by_id, status, confirmed_at, updated_at) VALUES (gen_random_uuid(), 'GRN-ORD-0001', $1, $2, now() - interval '1 day', $3, 'CONFIRMED', now() - interval '1 day', now()) RETURNING id",
      [purchase, supplier, owner],
    );
    let lineNo = 0;
    for (const [productId, name, unitName, qty, cost, retail, batchNumber] of [
      [products.a, "Order Soap A", "Piece", "100", "750.0000", "1000.00", "B-ORD-001"],
      [products.a, "Order Soap A", "Piece", "50", "700.0000", "1000.00", "B-ORD-002"],
      [products.b, "Order Rice B", "Kilogram", "100", "150.0000", "900.00", "B-ORD-003"],
      [products.c, "Order Tea C", "Piece", "100", "70.0000", "120.00", "B-ORD-004"],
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

// ------------------------------------------------------------------- tests ---

test.describe("collect order, then deliver (T134)", () => {
  test("collect: not a sale; the stock is reserved, nothing counts in sales, profit or the shop's balance", async ({ page }) => {
    await login(page);
    const before = { money: await money(), owes: await owes(ids.alpha) };
    await page.goto("/orders/new");
    await chooseShop(page, "Order Shop Alpha");
    await expect(v(page.getByTestId("delivery-shop-outstanding"))).toHaveText(rs(5000)); // for reference
    await expect(v(page.getByLabel("Amount received now"))).toHaveCount(0); // no money is taken now

    // The owner's example: batch bought at 750, sold at 760, retail 1,000, 2 packets.
    await addProduct(page, "Order Soap A");
    const a1 = await allocate(page, { product: "Order Soap A", batch: "B-ORD-001", quantity: "2", price: "760", retail: "1000" });
    await expect(a1.getByTestId("allocation-total")).toHaveText(rs(1520));
    await expect(a1.getByTestId("allocation-cost")).toHaveText(rs(1500));
    await expect(a1.getByTestId("allocation-profit")).toHaveText(`${rs(20)} (1.32%)`);
    await expect(a1.getByTestId("allocation-shop-profit")).toHaveText(rs(480));
    await expect(a1).toContainText("98 pcs left in this batch after this order");
    // A second batch of the same product, its own buying price.
    const a2 = await allocate(page, { product: "Order Soap A", batch: "B-ORD-002", quantity: "3", price: "760", retail: "1000" });
    await expect(a2.getByTestId("allocation-cost")).toHaveText(rs(2100));
    await addProduct(page, "Order Tea C");
    await allocate(page, { product: "Order Tea C", batch: "B-ORD-004", quantity: "10", price: "100", retail: "120" });

    // 1,520 + 2,280 + 1,000; cost 1,500 + 2,100 + 700; shop margin 480 + 720 + 200.
    const summary = v(page.getByTestId("delivery-summary"));
    await expect(summary.getByTestId("delivery-total")).toHaveText(rs(4800));
    await expect(summary.getByTestId("delivery-cogs")).toHaveText(rs(4300));
    await expect(summary.getByTestId("delivery-profit")).toHaveText(`${rs(500)} (10.42%)`);
    await expect(summary.getByTestId("delivery-profit-percent")).toHaveText("10.42%");
    await expect(summary.getByTestId("delivery-shop-profit")).toHaveText(rs(1400));
    await expect(summary.getByTestId("delivery-quantity")).toHaveText("15");
    await v(page.getByRole("button", { name: "Review order" })).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Save order" }).click();
    await expect(page).toHaveURL(/\/deliveries\/[0-9a-f-]{36}(\?|$)/, { timeout: 30_000 });
    ids.order1 = page.url().match(/deliveries\/([0-9a-f-]{36})/)![1];
    const s = await sale(ids.order1);
    numbers.add(s.order);
    numbers.add(s.number);
    expect(s).toMatchObject({ fulfilment: "PENDING_DELIVERY", status: "POSTED", revision: 1, total: "4800.00", cogs: "4300.00", paid: "0.00", payment: "UNPAID", previous: null, received: null, current: 3 });
    expect(s.order).toMatch(/^ORD-\d{4}-\d{6}$/);
    expect(s.number).toMatch(/^INV-\d{4}-\d{6}$/);
    ids.order1Number = s.order;

    // No stock taken: the quantities are reserved. No sale, no money, no balance.
    expect(await stock()).toEqual({ a1: "100.000", a2: "50.000", b: "100.000", c: "100.000" });
    expect(await reservedStock()).toEqual({ a1: "2.000", a2: "3.000", b: "0.000", c: "10.000" });
    expect(await todaysSales(ids.alpha)).toEqual(NO_SALES);
    expect(await money()).toEqual(before.money);
    expect(await owes(ids.alpha)).toBe(before.owes);
    await expect(v(page.getByTestId("order-pending"))).toContainText("Not a sale yet");
    await expect(v(page.getByTestId("order-shop-outstanding"))).toHaveText(rs(5000));
    // Another order sees only what is left: the batch card shows the reservation.
    await page.goto("/orders/new");
    await chooseShop(page, "Order Shop Beta");
    await addProduct(page, "Order Soap A");
    await expect(batchRow(page, "Order Soap A", "B-ORD-001").getByTestId("delivery-batch-available")).toContainText("98 pcs available");
    await expect(batchRow(page, "Order Soap A", "B-ORD-001").getByTestId("delivery-batch-reserved")).toContainText("2 reserved by other orders");
    await page.goto(`/shops/${ids.alpha}`);
    await expect(v(page.getByTestId("shop-outstanding"))).toHaveText(rs(5000));
    await expect(v(page.getByTestId("shop-open-order"))).toContainText(s.order);
    // Nothing can be paid on it before delivery.
    await page.goto(`/payments/collect?shop=${ids.alpha}`);
    await expect(v(page.getByRole("checkbox", { name: /^Pay / })).first()).toBeVisible();
    await expect(v(page.getByRole("checkbox", { name: `Pay ${s.number}` }))).toHaveCount(0);
    await page.goto("/dashboard");
    await expect(v(page.getByTestId("kpi-pending-orders"))).toContainText("not in sales until delivered");
  });

  test("ORDER CONFIRMATION – PENDING DELIVERY: per batch, no balance, payment or cost; the internal copy has them", async ({ page }) => {
    await login(page);
    await page.goto(`/deliveries/${ids.order1}/confirmation`);
    const doc = v(page.getByTestId("order-confirmation"));
    await expect(doc).toContainText("ORDER CONFIRMATION – PENDING DELIVERY");
    await expect(doc.getByTestId("order-number")).toHaveText(ids.order1Number);
    await expect(doc.getByTestId("order-shop")).toHaveText("Order Shop Alpha");
    await expect(doc.getByTestId("order-line")).toHaveCount(3);
    await expect(doc.getByTestId("order-line-batch")).toHaveText(["B-ORD-001", "B-ORD-002", "B-ORD-004"]);
    await expect(doc.getByTestId("order-line-total")).toHaveText([rs(1520), rs(2280), rs(1000)]);
    await expect(doc.getByTestId("order-total")).toHaveText(rs(4800));
    await expect(doc.getByTestId("order-products")).toHaveText("2");
    await expect(doc.getByTestId("order-quantity")).toHaveText("15");
    await expect(doc.getByTestId("order-shop-margin")).toHaveText(rs(1400));
    await expect(doc).toContainText("ORD-A");
    const html = await (await page.request.get(`/deliveries/${ids.order1}/confirmation`)).text();
    for (const secret of ["5,000.00", "750.00", "4,300.00", "Gross profit", "Outstanding", "Amount paid", "Order Test Supplier", "PUR-ORD"]) {
      expect(html, `the shop's copy must not contain ${secret}`).not.toContain(secret);
    }
    // The owner's internal copy: buying prices, batch costs, gross profit.
    await page.goto(`/deliveries/${ids.order1}/confirmation?internal=1`);
    await expect(v(page.getByTestId("order-internal"))).toBeVisible();
    await expect(v(page.getByTestId("order-line-cost"))).toHaveText([rs(1500), rs(2100), rs(700)]);
    await expect(v(page.getByTestId("order-cost"))).toHaveText(rs(4300));
    await expect(v(page.getByTestId("order-profit"))).toContainText(rs(500));
    // Thermal (RawBT): the order confirmation, never an invoice.
    await page.goto(`/deliveries/${ids.order1}/receipt`);
    await expect(v(page.getByTestId("receipt-title"))).toContainText("ORDER CONFIRMATION");
    await expect(v(page.getByTestId("receipt-title"))).toContainText("PENDING DELIVERY");
    await expect(v(page.getByTestId("receipt-total"))).toHaveText(rs(4800));
    await expect(v(page.getByTestId("receipt-paid"))).toHaveCount(0);
    const thermal = await (await page.request.get(`/deliveries/${ids.order1}/receipt`)).text();
    for (const secret of ["5,000.00", "750.00", "4,300.00"]) expect(thermal).not.toContain(secret);
    // The invoice of an order not yet delivered is its confirmation.
    await page.goto(`/deliveries/${ids.order1}/invoice`);
    await expect(page).toHaveURL(new RegExp(`/deliveries/${ids.order1}/confirmation$`));
  });

  test("pending orders: search, status, date and sort; the collect form shows the shop's waiting order", async ({ page }) => {
    await login(page);
    ids.order2 = await collect(page, "Order Shop Beta", [{ product: "Order Rice B", batch: "B-ORD-003", quantity: "5", price: "700", retail: "900" }]);
    ids.order2Number = (await sale(ids.order2)).order;
    // The summary covers every pending order (other specs may leave some); this spec's add 8,300 and 3,250 profit.
    const open = await row<{ n: number; value: string; profit: string }>(
      "SELECT count(*)::int AS n, COALESCE(sum(total_amount), 0)::numeric(14,2)::text AS value, COALESCE(sum(total_amount - cogs_amount), 0)::numeric(14,2)::text AS profit FROM deliveries WHERE order_number IS NOT NULL AND status = 'POSTED' AND fulfilment_status = 'PENDING_DELIVERY'",
    );
    const mine = await row<{ value: string; profit: string }>(
      "SELECT sum(total_amount)::numeric(14,2)::text AS value, sum(total_amount - cogs_amount)::numeric(14,2)::text AS profit FROM deliveries WHERE id = ANY($1::uuid[])",
      [[ids.order1, ids.order2]],
    );
    expect(mine).toEqual({ value: "8300.00", profit: "3250.00" }); // 500 + 2,750
    await page.goto("/orders");
    await expect(v(page.getByTestId("orders-open-count"))).toHaveText(`${open.n} order${open.n === 1 ? "" : "s"}`);
    await expect(v(page.getByTestId("orders-open-value"))).toHaveText(rs(open.value));
    await expect(v(page.getByTestId("orders-open-profit"))).toHaveText(rs(open.profit));
    const rows = v(page.getByTestId("order-row"));
    await page.goto("/orders?q=Order%20Shop");
    await expect(rows).toHaveCount(2);
    await expect(rows.first().getByTestId("order-row-number")).toHaveText(ids.order2Number); // newest first
    await expect(rows.filter({ hasText: ids.order1Number }).getByTestId("order-row-profit")).toHaveText(rs(500));
    await page.goto("/orders?q=Order%20Shop&sort=oldest");
    await expect(rows.first().getByTestId("order-row-number")).toHaveText(ids.order1Number);
    await page.goto("/orders?q=Order%20Shop%20Beta");
    await expect(rows).toHaveCount(1);
    await page.goto(`/orders?q=${ids.order1Number}`);
    await expect(rows).toHaveCount(1);
    await page.goto("/orders?status=delivered&q=Order%20Shop");
    await expect(rows).toHaveCount(0);
    await page.goto(`/orders?from=${TODAY}&to=${TODAY}&q=Order%20Shop`);
    await expect(rows).toHaveCount(2);
    await page.goto("/orders/new");
    await chooseShop(page, "Order Shop Alpha");
    await expect(v(page.getByTestId("shop-pending-order"))).toContainText(ids.order1Number);
  });

  test("changes before delivery apply by the difference; the order as it was is kept", async ({ page }) => {
    await login(page);
    await page.goto(`/deliveries/${ids.order1}/edit`);
    await expect(v(page.getByTestId("editing-banner"))).toContainText(ids.order1Number);
    // Quantity down: 10 -> 8 tea at Rs. 100 (bought at Rs. 70): revenue -200, cost -140, profit -60, 2 back to the batch.
    await batchRow(page, "Order Tea C", "B-ORD-004").getByLabel(/^Quantity/).fill("8");
    await expect(v(page.getByTestId("delivery-summary")).getByTestId("delivery-total")).toHaveText(rs(4600));
    await v(page.getByRole("button", { name: "Save changes (keep pending)" })).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Save changes" }).click();
    await expect(toast(page, "Order updated.")).toBeVisible({ timeout: 30_000 });
    expect(await sale(ids.order1)).toMatchObject({ fulfilment: "PENDING_DELIVERY", revision: 2, total: "4600.00", cogs: "4160.00", current: 3, replaced: 3 });
    // Only the reservation changed: no stock moved, still no sale.
    expect(await stock()).toEqual({ a1: "100.000", a2: "50.000", b: "100.000", c: "100.000" });
    expect(await reservedStock()).toEqual({ a1: "2.000", a2: "3.000", b: "5.000", c: "8.000" });

    // A batch moved (B-ORD-002 -> B-ORD-001, same quantity and price: revenue unchanged, cost from the new batch) and a product added.
    await page.goto(`/deliveries/${ids.order1}/edit`);
    await batchRow(page, "Order Soap A", "B-ORD-002").getByRole("checkbox", { name: /Take from batch B-ORD-002\b/ }).uncheck();
    await batchRow(page, "Order Soap A", "B-ORD-001").getByLabel(/^Quantity/).fill("5");
    await addProduct(page, "Order Rice B");
    await allocate(page, { product: "Order Rice B", batch: "B-ORD-003", quantity: "1", price: "700", retail: "900" });
    await v(page.getByLabel("Why it changed")).fill("Shop asked for rice too");
    await v(page.getByRole("button", { name: "Save changes (keep pending)" })).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Save changes" }).click();
    await expect(toast(page, "Order updated.")).toBeVisible({ timeout: 30_000 });
    // 5 x 760 + 8 x 100 + 1 x 700 = 5,300; cost 3,750 + 560 + 150 = 4,460.
    expect(await sale(ids.order1)).toMatchObject({ revision: 3, total: "5300.00", cogs: "4460.00", current: 3, replaced: 6 });
    expect(await stock()).toEqual({ a1: "100.000", a2: "50.000", b: "100.000", c: "100.000" });
    expect(await reservedStock()).toEqual({ a1: "5.000", a2: "0.000", b: "6.000", c: "8.000" }); // order2 holds 5 kg of rice
    expect(await todaysSales(ids.alpha)).toEqual(NO_SALES);
    expect(await owes(ids.alpha)).toBe("5000.00"); // still not owed
    await expect(v(page.getByTestId("delivery-history-entry"))).toHaveCount(2);
    await expect(v(page.getByTestId("delivery-history"))).toContainText("Shop asked for rice too");
  });

  test("complete delivery: the sale is recorded once (stock, sales, profit), the balance and payment follow", async ({ page, context }) => {
    await login(page);
    const stale = await context.newPage(); // the same order open twice
    await stale.goto(`/deliveries/${ids.order1}/edit#complete`);
    await page.goto(`/deliveries/${ids.order1}/edit#complete`);
    const section = v(page.getByTestId("payment-collection"));
    await expect(section.getByTestId("collection-previous")).toHaveText(rs(5000));
    await expect(section.getByTestId("collection-order")).toHaveText(rs(5300));
    await expect(section.getByTestId("collection-payable")).toHaveText(rs(10300));
    await section.getByLabel("Payment received").fill("10300.01");
    await section.getByTestId("complete-delivery").click();
    await expect(v(page.getByText("The payment received can't be more than the shop owes with this order (Rs. 10,300.00)."))).toBeVisible();
    await section.getByLabel("Payment received").fill("8000");
    await expect(section.getByTestId("collection-final")).toHaveText(rs(2300));
    const before = await stock();
    await complete(page, "8000", "Bank transfer");
    await expect(page).toHaveURL(new RegExp(`/deliveries/${ids.order1}(\\?|$)`), { timeout: 30_000 });
    await expect(toast(page, "Delivery completed.")).toBeVisible();
    await expect(v(page.getByTestId("order-delivered"))).toBeVisible();

    // The sale, once: the reserved stock taken from exactly its batches, sales and profit on the delivery day.
    expect(before).toEqual({ a1: "100.000", a2: "50.000", b: "100.000", c: "100.000" });
    expect(await stock()).toEqual({ a1: "95.000", a2: "50.000", b: "99.000", c: "92.000" });
    expect(await reservedStock()).toEqual({ a1: "0.000", a2: "0.000", b: "5.000", c: "0.000" });
    expect(await sale(ids.order1)).toMatchObject({ fulfilment: "DELIVERED", total: "5300.00", paid: "5300.00", payment: "PAID", previous: "5000.00", received: "8000.00", delivered: TODAY });
    expect(await todaysSales(ids.alpha)).toEqual({ sales: "5300.00", profit: "840.00" });
    await page.goto(`/reports/view?report=sales-trend&period=custom&from=${TODAY}&to=${TODAY}&grain=day&shop=${ids.alpha}`);
    await expect(v(page.getByTestId("report-total-sales"))).toHaveText(rs(5300));
    expect(await owes(ids.alpha)).toBe("2300.00"); // 5,000 + 5,300 - 8,000
    const receipt = await row<{ n: number; amount: string; method: string; cash: string; older: string }>(
      `SELECT count(*)::int AS n, max(p.amount)::text AS amount, max(p.method::text) AS method,
              (SELECT string_agg(e.amount::text || ' ' || e.direction, ',') FROM cashbook_entries e WHERE e.customer_payment_id = max(p.id::text)::uuid) AS cash,
              (SELECT a.paid_amount::text FROM shop_balance_adjustments a WHERE a.shop_id = $2 AND a.type = 'OPENING_BALANCE') AS older
       FROM customer_payments p JOIN customer_payment_allocations x ON x.payment_id = p.id WHERE x.delivery_id = $1`,
      [ids.order1, ids.alpha],
    );
    expect(receipt).toEqual({ n: 1, amount: "8000.00", method: "BANK_TRANSFER", cash: "8000.00 IN", older: "2700.00" });

    // The final invoice: order ID, delivery date, payment summary and method.
    await page.goto(`/deliveries/${ids.order1}/invoice`);
    const doc = v(page.getByTestId("invoice-document"));
    await expect(doc.getByTestId("invoice-order")).toHaveText(ids.order1Number);
    await expect(doc.getByTestId("invoice-delivered-on")).toBeVisible();
    await expect(doc.getByTestId("invoice-summary-previous")).toHaveText(rs(5000));
    await expect(doc.getByTestId("invoice-summary-payable")).toHaveText(rs(10300));
    await expect(doc.getByTestId("invoice-summary-received")).toHaveText(rs(8000));
    await expect(doc.getByTestId("invoice-summary-method")).toHaveText("Bank transfer");
    await expect(doc.getByTestId("invoice-summary-final")).toHaveText(rs(2300));
    await expect(doc.getByTestId("invoice-line-batch").first()).toContainText("B-ORD-001");
    await page.goto(`/deliveries/${ids.order1}/receipt`);
    await expect(v(page.getByTestId("receipt-summary-method"))).toHaveText("Bank transfer");
    await expect(v(page.getByTestId("receipt-summary-final"))).toHaveText(rs(2300));

    // The other tab completes it again: it only opens the delivered invoice.
    await complete(stale, "8000");
    await expect(stale).toHaveURL(new RegExp(`/deliveries/${ids.order1}(\\?|$)`), { timeout: 30_000 });
    await expect(toast(stale, "This order was already delivered.")).toBeVisible();
    expect(await owes(ids.alpha)).toBe("2300.00");
    expect(await stock()).toEqual({ a1: "95.000", a2: "50.000", b: "99.000", c: "92.000" }); // never taken twice
    expect(await todaysSales(ids.alpha)).toEqual({ sales: "5300.00", profit: "840.00" });
    expect((await row<{ n: number }>("SELECT count(*)::int AS n FROM customer_payment_allocations WHERE delivery_id = $1", [ids.order1])).n).toBe(1);
    await stale.close();

    // Off the pending list, in the delivery history.
    await page.goto("/orders?q=Order%20Shop");
    await expect(v(page.getByTestId("order-row")).filter({ hasText: ids.order1Number })).toHaveCount(0);
    await page.goto("/orders?status=delivered");
    await expect(v(page.getByTestId("order-row")).filter({ hasText: ids.order1Number })).toContainText("Paid");
    await page.goto(`/deliveries?stage=delivered&shop=${ids.alpha}`);
    await expect(v(page.getByTestId("delivery-row"))).toHaveCount(1);
  });

  test("no payment and full payment", async ({ page }) => {
    await login(page);
    // Beta, no payment: everything owed.
    await page.goto(`/deliveries/${ids.order2}/edit`);
    await complete(page, "0");
    await expect(toast(page, "Delivery completed.")).toBeVisible({ timeout: 30_000 });
    expect(await sale(ids.order2)).toMatchObject({ fulfilment: "DELIVERED", paid: "0.00", payment: "UNPAID", previous: "5000.00", received: "0.00" });
    expect(await owes(ids.beta)).toBe("8500.00");
    expect(await todaysSales(ids.beta)).toEqual({ sales: "3500.00", profit: "2750.00" });
    expect(await remaining("B-ORD-003")).toBe("94.000");

    // Gamma, full payment: what it owed before and this order.
    ids.order3 = await collect(page, "Order Shop Gamma", [{ product: "Order Tea C", batch: "B-ORD-004", quantity: "5", price: "100", retail: "120" }]);
    await page.goto(`/deliveries/${ids.order3}/edit`);
    await expect(v(page.getByTestId("collection-payable"))).toHaveText(rs(5500));
    await complete(page, "full");
    await expect(toast(page, "Delivery completed.")).toBeVisible({ timeout: 30_000 });
    expect(await sale(ids.order3)).toMatchObject({ paid: "500.00", payment: "PAID", received: "5500.00" });
    expect(await owes(ids.gamma)).toBe("0.00");
  });

  test("cancelling before delivery: the reservation ends; no stock moved, no sale, no balance", async ({ page }) => {
    await login(page);
    const beforeOwes = await owes(ids.beta);
    const beforeSales = await todaysSales(ids.beta);
    ids.order4 = await collect(page, "Order Shop Beta", [{ product: "Order Soap A", batch: "B-ORD-002", quantity: "4", price: "760", retail: "1000" }]);
    expect(await remaining("B-ORD-002")).toBe("50.000");
    expect((await reservedStock()).a2).toBe("4.000");
    expect(await todaysSales(ids.beta)).toEqual(beforeSales);
    expect(await owes(ids.beta)).toBe(beforeOwes);
    await v(page.getByRole("button", { name: "Cancel order" })).click();
    await page.getByRole("dialog").getByLabel("Reason").fill("Shop cancelled the order");
    await page.getByRole("dialog").getByRole("button", { name: "Cancel order" }).click();
    await expect(toast(page, /cancelled\. Its reserved stock is free again; no sale was recorded/)).toBeVisible({ timeout: 30_000 });
    expect(await remaining("B-ORD-002")).toBe("50.000");
    expect((await reservedStock()).a2).toBe("0.000");
    expect((await row<{ n: number }>("SELECT count(*)::int AS n FROM stock_movements m JOIN delivery_lines l ON l.id = m.delivery_line_id WHERE l.delivery_id = $1", [ids.order4])).n).toBe(0);
    expect(await sale(ids.order4)).toMatchObject({ status: "VOIDED", fulfilment: "PENDING_DELIVERY", paid: "0.00" });
    expect(await todaysSales(ids.beta)).toEqual(beforeSales);
    expect(await owes(ids.beta)).toBe(beforeOwes);
    expect((await row<{ n: number }>("SELECT count(*)::int AS n FROM audit_logs WHERE entity_id = $1 AND action = 'order.cancel'", [ids.order4])).n).toBe(1);
    await page.goto(`/deliveries/${ids.order4}/edit`);
    await expect(v(page.getByTestId("edit-voided"))).toContainText("cancelled");
    await page.goto("/orders?status=cancelled&q=Order%20Shop");
    await expect(v(page.getByTestId("order-row"))).toHaveCount(1);
  });

  test("the database refuses to pay a pending order or undo a delivery; every rule holds", async ({ page }) => {
    await login(page);
    ids.order5 = await collect(page, "Order Shop Alpha", [{ product: "Order Tea C", batch: "B-ORD-004", quantity: "1", price: "100", retail: "120" }]);
    const refused = (sql: string) =>
      withTestDb(async (c) => {
        try {
          await c.query(sql);
          return "accepted";
        } catch (error) {
          return (error as Error).message;
        }
      });
    expect(await refused(`UPDATE deliveries SET paid_amount = 100, payment_status = 'PAID' WHERE id = '${ids.order5}'`)).toMatch(/deliveries_pending_order/);
    expect(await refused(`UPDATE deliveries SET fulfilment_status = 'PENDING_DELIVERY', delivered_on = NULL, delivered_at = NULL, delivered_by_id = NULL WHERE id = '${ids.order1}'`)).toMatch(/can't go back to pending/);
    expect(await refused(`UPDATE deliveries SET order_number = 'ORD-X' WHERE id = '${ids.order1}'`)).toMatch(/order number never changes/);
    expect(await refused(`UPDATE deliveries SET previous_balance = 0 WHERE id = '${ids.order1}'`)).toMatch(/recorded once/);
    expect(
      await refused(
        `UPDATE deliveries SET fulfilment_status = 'DELIVERED', delivered_on = CURRENT_DATE, delivered_at = now(), delivered_by_id = created_by_id, previous_balance = 0, received_at_delivery = 0 WHERE id = '${ids.order4}'`,
      ),
    ).toMatch(/is cancelled/);

    // Leave nothing pending behind (the later specs expect delivered sales only).
    await page.goto(`/deliveries/${ids.order5}`);
    await v(page.getByRole("button", { name: "Cancel order" })).click();
    await page.getByRole("dialog").getByLabel("Reason").fill("Test order");
    await page.getByRole("dialog").getByRole("button", { name: "Cancel order" }).click();
    await expect(toast(page, /cancelled/)).toBeVisible({ timeout: 30_000 });

    const results = await withTestDb((client) => runIntegrityChecks((sql) => client.query(sql)));
    expect(results).toHaveLength(INTEGRITY_CHECKS.length);
    const broken = results.flatMap(({ check, violations }) => violations.filter((r) => Object.values(r).some((value) => numbers.has(String(value)))).map((r) => ({ id: check.id, r })));
    expect(broken).toEqual([]);
  });
});
