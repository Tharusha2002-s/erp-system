import type { Browser, Locator, Page } from "@playwright/test";
import { formatMoney } from "../../lib/format";
import { queryOne, withTestDb } from "./fixtures/db";
import { OWNER, completeDelivery, expect, fillLogin, login, test } from "./helpers";

/**
 * Stage 8: shop deliveries and invoices; T134 / T135: every sale is collected
 * as an order (its stock only reserved, no sale yet) and becomes the sale when
 * it is delivered (stock taken, sales and profit, the shop's balance, payment). Runs after the GRN spec (file order)
 * with its own suppliers, shops and products; stock is RECEIVED through real
 * GRN rows (purchase -> batch -> GRN line -> GRN_RECEIPT movement).
 *
 *   PUR-DLV-0001 (Ceylon Traders)  Sunlight 50 pcs @ 100   B-DLV-0001
 *                                  Marie Biscuit 40 pcs @ 80  B-DLV-0003
 *                                  Red Rice 25 kg @ 180.50  B-DLV-0004
 *                                  Cooking Oil 10 pcs @ 450 (no Sinhala name)  B-DLV-0005
 *                                  Old Soap 5 pcs @ 50 (product inactive)  B-DLV-0006
 *   PUR-DLV-0002 (Lanka Soap Co.)  Sunlight 30 pcs @ 120   B-DLV-0002
 *   Plain Tea: active, never received (no stock, never offered)
 *   Shops: Saman Stores (Kandy), Nimal Grocery (Galle), Closed Shop (inactive)
 */

const v = <T extends { filter(o: { visible: boolean }): T }>(locator: T) => locator.filter({ visible: true });
const toast = (page: Page, text: string | RegExp) => page.locator("[data-sonner-toast]").filter({ hasText: text });
const ids: Record<string, string> = {};
const rs = (value: string) => formatMoney(value);

async function row<T extends Record<string, unknown>>(sql: string, params: unknown[] = []) {
  return (await queryOne<T>(sql, params))!;
}
const remaining = async (batch: string) =>
  (await row<{ r: string }>("SELECT remaining_quantity::text AS r FROM stock_batches WHERE batch_number = $1", [batch])).r;
/** What orders waiting for delivery reserve in a batch (T135). */
const reserved = async (batch: string) =>
  (
    await row<{ r: string }>(
      `SELECT COALESCE(sum(l.quantity), 0)::numeric(14,3)::text AS r FROM delivery_lines l JOIN deliveries d ON d.id = l.delivery_id JOIN stock_batches b ON b.id = l.batch_id
       WHERE b.batch_number = $1 AND l.replaced_at IS NULL AND d.status = 'POSTED' AND d.fulfilment_status = 'PENDING_DELIVERY'`,
      [batch],
    )
  ).r;

async function signedIn(browser: Browser) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto("/login");
  await fillLogin(page, OWNER.email, OWNER.password);
  await expect(page).toHaveURL(/\/dashboard$/);
  return { context, page };
}

// ------------------------------------------------------------- form helpers ---

type Allocation = { batch: string; quantity: string; price: string; retail: string };

async function chooseShop(page: Page, search: string, name: string) {
  const box = v(page.getByRole("combobox", { name: "Search shops" }));
  await box.fill(search);
  await v(page.getByRole("option", { name: new RegExp(name) })).first().click();
  await expect(v(page.getByTestId("delivery-shop"))).toContainText(name);
}

async function addProduct(page: Page, search: string, name: string): Promise<Locator> {
  const box = v(page.getByRole("combobox", { name: "Search products" }));
  await box.fill(search);
  await v(page.getByRole("option", { name: new RegExp(name) })).first().click();
  const group = v(page.getByTestId("delivery-product")).filter({ hasText: name });
  await expect(group.getByTestId("delivery-batch").first()).toBeVisible();
  return group;
}

async function allocate(group: Locator, a: Allocation) {
  const batch = group.getByTestId("delivery-batch").filter({ hasText: a.batch });
  await batch.getByRole("checkbox", { name: new RegExp(`Take from batch ${a.batch}\\b`) }).check();
  await batch.getByLabel(/^Quantity/).fill(a.quantity);
  await batch.getByLabel("Your price / unit").fill(a.price);
  await batch.getByLabel("Shop retail price / unit").fill(a.retail);
  return batch;
}

async function review(page: Page) {
  await v(page.getByRole("button", { name: "Review order" })).click();
  await expect(page.getByRole("alertdialog")).toBeVisible();
}

async function confirm(page: Page) {
  await page.getByRole("alertdialog").getByRole("button", { name: "Save order" }).click();
  await expect(page).toHaveURL(/\/deliveries\/[0-9a-f-]{36}(\?|$)/, { timeout: 30_000 });
  return page.url().match(/deliveries\/([0-9a-f-]{36})/)![1];
}

// ------------------------------------------------------------------ fixture ---

test.describe.configure({ mode: "serial", timeout: 120_000 });

test.beforeAll(async () => {
  await withTestDb(async (client) => {
    const one = async (sql: string, params: unknown[] = []) => (await client.query<{ id: string }>(sql, params)).rows[0].id;
    const owner = await one("SELECT id FROM users LIMIT 1");
    const pcs = await one("SELECT id FROM units WHERE symbol = 'pcs'");
    const kg = await one("SELECT id FROM units WHERE symbol = 'kg'");
    const supplierA = await one("INSERT INTO suppliers (id, name, updated_at) VALUES (gen_random_uuid(), 'Ceylon Traders', now()) RETURNING id");
    const supplierB = await one("INSERT INTO suppliers (id, name, updated_at) VALUES (gen_random_uuid(), 'Lanka Soap Co.', now()) RETURNING id");
    const category = await one("INSERT INTO categories (id, name, updated_at) VALUES (gen_random_uuid(), 'Household', now()) RETURNING id");
    const product = (name: string, si: string | null, sku: string, unit: string, active = true) =>
      one(
        "INSERT INTO products (id, product_name_en, product_name_si, sku, unit_id, category_id, is_active, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6, now()) RETURNING id",
        [name, si, sku, unit, category, active],
      );
    ids.sunlight = await product("Sunlight Soap", "සන්ලයිට් සබන්", "SUN001", pcs);
    ids.marie = await product("Marie Biscuit", "මාරි බිස්කට්", "MAR001", pcs);
    ids.rice = await product("Red Rice", "රතු සහල්", "RRC001", kg);
    ids.oil = await product("Cooking Oil", null, "OIL001", pcs);
    ids.oldSoap = await product("Old Soap", "පරණ සබන්", "OLD001", pcs);
    ids.tea = await product("Plain Tea", "තේ කොළ", "TEA009", pcs);
    const shop = (name: string, owner: string | null, phone: string | null, address: string | null, city: string | null, active = true) =>
      one("INSERT INTO shops (id, name, owner_name, phone, address, city, is_active, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6, now()) RETURNING id", [
        name,
        owner,
        phone,
        address,
        city,
        active,
      ]);
    ids.saman = await shop("Saman Stores", "Saman Perera", "077 123 4567", "12 Main Street", "Kandy");
    ids.nimal = await shop("Nimal Grocery", "Nimal Silva", "071 765 4321", "4 Beach Road", "Galle");
    ids.closed = await shop("Closed Shop", null, null, null, "Matara", false);

    // A received purchase: purchase + lines + ACTIVE batches + confirmed GRN + GRN_RECEIPT movements.
    let grnNo = 0;
    const receive = async (number: string, supplier: string, lines: [string, string, string, string, string, string][]) => {
      const total = lines.reduce((t, [, , , qty, cost]) => t + Math.round(Number(qty) * Number(cost) * 100), 0) / 100;
      const purchase = await one(
        "INSERT INTO purchases (id, purchase_number, supplier_id, purchase_date, total_amount, status, payment_status, created_by_id, updated_at) VALUES (gen_random_uuid(), $1, $2, CURRENT_DATE - 2, $3, 'RECEIVED', 'UNPAID', $4, now()) RETURNING id",
        [number, supplier, total.toFixed(2), owner],
      );
      const grn = await one(
        "INSERT INTO goods_received_notes (id, grn_number, purchase_id, supplier_id, received_at, received_by_id, status, confirmed_at, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, now() - interval '1 day', $4, 'CONFIRMED', now() - interval '1 day', now()) RETURNING id",
        [`GRN-DLV-000${++grnNo}`, purchase, supplier, owner],
      );
      let lineNo = 0;
      for (const [productId, name, unitName, qty, cost, batchNumber] of lines) {
        lineNo++;
        const lineTotal = (Math.round(Number(qty) * Number(cost) * 100) / 100).toFixed(2);
        const purchaseLine = await one(
          "INSERT INTO purchase_lines (id, purchase_id, line_no, product_id, quantity, received_quantity, unit_cost, recommended_unit_price, line_total, product_name_en_snapshot, unit_name_snapshot) VALUES (gen_random_uuid(), $1, $2, $3, $4, $4, $5, $6, $7, $8, $9) RETURNING id",
          [purchase, lineNo, productId, qty, cost, (Number(cost) * 1.4).toFixed(2), lineTotal, name, unitName],
        );
        const batch = await one(
          "INSERT INTO stock_batches (id, batch_number, purchase_line_id, product_id, supplier_id, unit_cost, recommended_unit_price, initial_quantity, remaining_quantity, status, first_received_at, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6, $7, $7, 'ACTIVE', now() - interval '1 day', now()) RETURNING id",
          [batchNumber, purchaseLine, productId, supplier, cost, (Number(cost) * 1.4).toFixed(2), qty],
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
    };
    await receive("PUR-DLV-0001", supplierA, [
      [ids.sunlight, "Sunlight Soap", "Piece", "50", "100.0000", "B-DLV-0001"],
      [ids.marie, "Marie Biscuit", "Piece", "40", "80.0000", "B-DLV-0003"],
      [ids.rice, "Red Rice", "Kilogram", "25", "180.5000", "B-DLV-0004"],
      [ids.oil, "Cooking Oil", "Piece", "10", "450.0000", "B-DLV-0005"],
      [ids.oldSoap, "Old Soap", "Piece", "5", "50.0000", "B-DLV-0006"],
    ]);
    await receive("PUR-DLV-0002", supplierB, [[ids.sunlight, "Sunlight Soap", "Piece", "30", "120.0000", "B-DLV-0002"]]);
    await client.query("UPDATE products SET is_active = false, updated_at = now() WHERE id = $1", [ids.oldSoap]);
  });
});

// ------------------------------------------------------------------- tests ---

test.describe("collect order and deliver", () => {
  test("shops and products are searchable; only active products with stock are offered", async ({ page }) => {
    await login(page);
    await page.goto("/orders/new");
    const shops = v(page.getByRole("combobox", { name: "Search shops" }));
    await shops.fill("Closed");
    await expect(v(page.getByText("No active shops match"))).toBeVisible(); // inactive shops aren't offered
    await chooseShop(page, "kandy", "Saman Stores");
    const shop = v(page.getByTestId("delivery-shop"));
    for (const text of ["Saman Perera", "077 123 4567", "12 Main Street, Kandy"]) await expect(shop).toContainText(text);
    await expect(v(page.getByTestId("delivery-shop-outstanding"))).toHaveText(rs("0"));

    const products = v(page.getByRole("combobox", { name: "Search products" }));
    await products.fill("සබන්"); // Sinhala search: Sunlight yes, inactive Old Soap no
    await expect(v(page.getByRole("option", { name: /Sunlight Soap/ }))).toContainText("80 pcs");
    await expect(v(page.getByRole("option", { name: /Old Soap/ }))).toHaveCount(0);
    await products.fill("plain tea");
    await expect(v(page.getByText("No products with stock match"))).toBeVisible(); // never received
    await products.fill("OIL001");
    await expect(v(page.getByRole("option", { name: /Cooking Oil/ }))).toBeVisible();
  });

  test("one invoice with two batches of the same product at different buying prices, and three other products", async ({ page }) => {
    await login(page);
    await page.goto("/orders/new");
    await chooseShop(page, "Saman", "Saman Stores");

    const sunlight = await addProduct(page, "sunlight", "Sunlight Soap");
    const batches = sunlight.getByTestId("delivery-batch");
    await expect(batches).toHaveCount(2);
    const first = batches.filter({ hasText: "B-DLV-0001" });
    for (const text of ["50 pcs available", "Buying price 100.00", "Ceylon Traders", "PUR-DLV-0001"]) await expect(first).toContainText(text);
    const second = batches.filter({ hasText: "B-DLV-0002" });
    for (const text of ["30 pcs available", "Buying price 120.00", "Lanka Soap Co.", "PUR-DLV-0002"]) await expect(second).toContainText(text);
    await expect(sunlight.getByRole("checkbox", { checked: true })).toHaveCount(0); // manual selection: nothing pre-ticked

    const a1 = await allocate(sunlight, { batch: "B-DLV-0001", quantity: "10", price: "150", retail: "175" });
    await expect(a1.getByTestId("allocation-total")).toHaveText(rs("1500"));
    await expect(a1.getByTestId("allocation-cost")).toHaveText(rs("1000"));
    await expect(a1.getByTestId("allocation-profit")).toHaveText(`${rs("500")} (33.33%)`);
    const a2 = await allocate(sunlight, { batch: "B-DLV-0002", quantity: "10", price: "155", retail: "180" });
    await expect(a2.getByTestId("allocation-cost")).toHaveText(rs("1200")); // its own batch price, never an average
    await expect(a2.getByTestId("allocation-profit")).toHaveText(`${rs("350")} (22.58%)`);

    const rice = await addProduct(page, "සහල්", "Red Rice");
    const r = await allocate(rice, { batch: "B-DLV-0004", quantity: "2.5", price: "333.33", retail: "360" });
    await expect(r.getByTestId("allocation-total")).toHaveText(rs("833.33")); // 833.325 rounded like PostgreSQL
    await expect(r.getByTestId("allocation-cost")).toHaveText(rs("451.25"));
    await expect(r.getByTestId("allocation-shop-profit")).toHaveText(rs("66.68"));

    const oil = await addProduct(page, "cooking", "Cooking Oil");
    await allocate(oil, { batch: "B-DLV-0005", quantity: "3", price: "520", retail: "600" });

    const marie = await addProduct(page, "MAR001", "Marie Biscuit");
    const m = await allocate(marie, { batch: "B-DLV-0003", quantity: "41", price: "95", retail: "110" });
    await expect(m.getByText("Only 40 pcs available in this batch.")).toBeVisible(); // each batch checked on its own
    await m.getByLabel(/^Quantity/).fill("1.5");
    await expect(m.getByText("This product's unit only allows whole numbers.")).toBeVisible();
    await m.getByLabel(/^Quantity/).fill("5");
    await expect(m.getByText("35 pcs left in this batch after this order")).toBeVisible();

    // 1500 + 1550 + 833.33 + 1560 + 475; cost 1000 + 1200 + 451.25 + 1350 + 400
    const summary = v(page.getByTestId("delivery-summary"));
    await expect(summary.getByTestId("delivery-total")).toHaveText(rs("5918.33"));
    await expect(summary.getByTestId("delivery-cogs")).toHaveText(rs("4401.25"));
    await expect(summary.getByTestId("delivery-profit")).toHaveText(`${rs("1517.08")} (25.63%)`);
    await expect(summary.getByTestId("delivery-profit-percent")).toHaveText("25.63%");
    await expect(summary.getByTestId("delivery-shop-profit")).toHaveText(rs("881.68"));
    await expect(summary.getByTestId("delivery-quantity")).toHaveText("30.5");
    await expect(v(page.getByLabel("Amount received now"))).toHaveCount(0); // collecting an order takes no money
    await v(page.getByLabel("Note on the invoice")).fill("Thank you for your business");
    await v(page.getByLabel("Internal note")).fill("SECRET-INTERNAL-NOTE");

    if (process.env.E2E_SCREENSHOTS) await page.screenshot({ path: `${process.env.E2E_SCREENSHOTS}/delivery-new.png`, fullPage: true });
    await review(page);
    const dialog = page.getByRole("alertdialog");
    await expect(dialog.getByTestId("review-line")).toHaveCount(5);
    await expect(dialog.getByTestId("review-total")).toHaveText(rs("5918.33"));
    ids.inv1 = await confirm(page);
    await expect(toast(page, "Order saved: pending delivery.")).toBeVisible();

    // Pending delivery (T135): not a sale yet; its stock is reserved, not taken; nothing owed.
    await expect(v(page.getByTestId("order-pending"))).toBeVisible();
    await expect(v(page.getByTestId("order-shop-outstanding"))).toHaveText(rs("0"));
    await expect(v(page.getByTestId("detail-payment-pending"))).toBeVisible();
    expect(await remaining("B-DLV-0001")).toBe("50.000");
    expect(await reserved("B-DLV-0001")).toBe("10.000");
    const pending = await row<Record<string, string>>(
      `SELECT order_number, fulfilment_status::text AS fulfilment, paid_amount::text AS paid, total_amount::text AS total FROM deliveries WHERE id = $1`,
      [ids.inv1],
    );
    expect(pending).toMatchObject({ fulfilment: "PENDING_DELIVERY", paid: "0.00", total: "5918.33" });
    expect(pending.order_number).toMatch(/^ORD-\d{4}-\d{6}$/);
    ids.order1 = pending.order_number;
    await page.goto(`/shops/${ids.saman}`);
    await expect(v(page.getByTestId("shop-outstanding"))).toHaveText(rs("0")); // not owed until delivered
    await expect(v(page.getByTestId("shop-open-order"))).toContainText(ids.order1);

    // Second visit: deliver it with Rs. 2,000 received.
    await completeDelivery(page, ids.inv1, { amount: "2000" });
    await expect(toast(page, "Delivery completed.")).toBeVisible();
    await expect(v(page.getByTestId("order-delivered"))).toBeVisible();

    // Owner view: one line per batch allocation with its own cost and profit.
    const rows = v(page.getByTestId("allocation-row"));
    await expect(rows).toHaveCount(5);
    await expect(rows.filter({ hasText: "B-DLV-0001" }).getByTestId("alloc-unit-cost")).toHaveText("100.00");
    await expect(rows.filter({ hasText: "B-DLV-0002" }).getByTestId("alloc-unit-cost")).toHaveText("120.00");
    await expect(rows.filter({ hasText: "B-DLV-0002" }).getByTestId("alloc-profit")).toContainText(rs("350"));
    await expect(v(page.getByTestId("detail-total"))).toHaveText(rs("5918.33"));
    await expect(v(page.getByTestId("detail-cogs"))).toHaveText(rs("4401.25"));
    await expect(v(page.getByTestId("detail-profit"))).toContainText(rs("1517.08"));
    await expect(v(page.getByTestId("detail-paid"))).toHaveText(rs("2000"));
    await expect(v(page.getByTestId("detail-outstanding"))).toHaveText(rs("3918.33"));
    await expect(v(page.getByTestId("delivery-payments"))).toContainText(/RCPT-\d{4}-\d{6}/);
    await expect(v(page.getByTestId("delivery-movement"))).toHaveCount(5);
    if (process.env.E2E_SCREENSHOTS) await page.screenshot({ path: `${process.env.E2E_SCREENSHOTS}/delivery-detail.png`, fullPage: true });

    // Database: invoice, snapshots, exact batch deductions, movements, payment, cashbook, audit.
    const d = await row<Record<string, string>>(
      `SELECT invoice_number AS number, total_amount::text AS total, cogs_amount::text AS cogs, shop_potential_profit::text AS shop_profit,
              paid_amount::text AS paid, payment_status::text AS payment, status::text AS status, shop_name_snapshot AS shop,
              shop_address_snapshot AS address, internal_notes AS internal
       FROM deliveries WHERE id = $1`,
      [ids.inv1],
    );
    expect(d).toMatchObject({ total: "5918.33", cogs: "4401.25", shop_profit: "881.68", paid: "2000.00", payment: "PARTIALLY_PAID", status: "POSTED", shop: "Saman Stores", address: "12 Main Street, Kandy", internal: "SECRET-INTERNAL-NOTE" });
    expect(d.number).toMatch(/^INV-\d{4}-\d{6}$/);
    ids.inv1Number = d.number;
    const lines = (
      await withTestDb((c) =>
        c.query<Record<string, string>>(
          `SELECT b.batch_number AS batch, l.quantity::text AS qty, l.unit_cost_snapshot::text AS cost, l.distributor_unit_price::text AS price,
                  l.line_total::text AS total, l.line_cost::text AS line_cost, l.invoice_display_name_snapshot AS display, l.product_name_en_snapshot AS en
           FROM delivery_lines l JOIN stock_batches b ON b.id = l.batch_id WHERE l.delivery_id = $1 ORDER BY l.line_no`,
          [ids.inv1],
        ),
      )
    ).rows;
    expect(lines).toEqual([
      { batch: "B-DLV-0001", qty: "10.000", cost: "100.0000", price: "150.00", total: "1500.00", line_cost: "1000.00", display: "සන්ලයිට් සබන්", en: "Sunlight Soap" },
      { batch: "B-DLV-0002", qty: "10.000", cost: "120.0000", price: "155.00", total: "1550.00", line_cost: "1200.00", display: "සන්ලයිට් සබන්", en: "Sunlight Soap" },
      { batch: "B-DLV-0004", qty: "2.500", cost: "180.5000", price: "333.33", total: "833.33", line_cost: "451.25", display: "රතු සහල්", en: "Red Rice" },
      { batch: "B-DLV-0005", qty: "3.000", cost: "450.0000", price: "520.00", total: "1560.00", line_cost: "1350.00", display: "Cooking Oil", en: "Cooking Oil" },
      { batch: "B-DLV-0003", qty: "5.000", cost: "80.0000", price: "95.00", total: "475.00", line_cost: "400.00", display: "මාරි බිස්කට්", en: "Marie Biscuit" },
    ]);
    expect(await remaining("B-DLV-0001")).toBe("40.000");
    expect(await remaining("B-DLV-0002")).toBe("20.000");
    expect(await remaining("B-DLV-0004")).toBe("22.500");
    expect(await remaining("B-DLV-0005")).toBe("7.000");
    expect(await remaining("B-DLV-0003")).toBe("35.000");
    expect(await remaining("B-DLV-0006")).toBe("5.000"); // untouched
    const money = await row<Record<string, string>>(
      `SELECT (SELECT count(*)::text FROM stock_movements m JOIN delivery_lines l ON l.id = m.delivery_line_id WHERE l.delivery_id = $1 AND m.movement_type = 'DELIVERY_OUT') AS movements,
              (SELECT string_agg(m.balance_after::text, ',' ORDER BY l.line_no) FROM stock_movements m JOIN delivery_lines l ON l.id = m.delivery_line_id WHERE l.delivery_id = $1) AS balances,
              (SELECT p.amount::text FROM customer_payment_allocations a JOIN customer_payments p ON p.id = a.payment_id WHERE a.delivery_id = $1) AS payment,
              (SELECT e.amount::text || ' ' || e.direction FROM cashbook_entries e JOIN customer_payment_allocations a ON a.payment_id = e.customer_payment_id WHERE a.delivery_id = $1) AS cashbook,
              (SELECT count(*)::text FROM audit_logs WHERE entity_id = $1::text AND action = 'order.collect') AS audits`,
      [ids.inv1],
    );
    expect(money).toEqual({ movements: "5", balances: "40.000,20.000,22.500,7.000,35.000", payment: "2000.00", cashbook: "2000.00 IN", audits: "1" });
    // Delivered once: the stock wasn't taken again; the visit's payment summary is kept.
    const visit = await row<Record<string, string>>(
      `SELECT fulfilment_status::text AS fulfilment, previous_balance::text AS previous, received_at_delivery::text AS received, delivered_on IS NOT NULL AS dated,
              (SELECT count(*)::text FROM audit_logs WHERE entity_id = $1::text AND action = 'order.deliver') AS delivered
       FROM deliveries WHERE id = $1::uuid`,
      [ids.inv1],
    );
    expect(visit).toEqual({ fulfilment: "DELIVERED", previous: "0.00", received: "2000.00", dated: true, delivered: "1" });

    // The inventory ledger links the delivery.
    await page.goto(`/inventory/movements?q=B-DLV-0002`);
    await expect(v(page.getByTestId("movement-row")).filter({ hasText: "Shop delivery" })).toContainText(d.number);
  });

  test("the shop invoice shows Sinhala names and selling prices only, never costs or profit", async ({ page }) => {
    await login(page);
    await page.goto(`/deliveries/${ids.inv1}/invoice`);
    const doc = v(page.getByTestId("invoice-document"));
    await expect(doc).toBeVisible();
    await expect(doc.getByTestId("invoice-number")).toHaveText(ids.inv1Number);
    await expect(doc.getByTestId("invoice-shop")).toHaveText("Saman Stores");
    for (const text of ["Saman Perera", "12 Main Street, Kandy", "077 123 4567", "Thank you for your business", "Authorized signature", "Received by (shop)"]) {
      await expect(doc).toContainText(text);
    }
    // Sunlight was sold at two prices -> two rows; Sinhala name first, English only as fallback.
    const lines = doc.getByTestId("invoice-line");
    await expect(lines).toHaveCount(5);
    await expect(doc.getByTestId("invoice-line-name")).toHaveText(["සන්ලයිට් සබන්", "සන්ලයිට් සබන්", "රතු සහල්", "Cooking Oil", "මාරි බිස්කට්"]);
    await expect(lines.nth(2).getByTestId("invoice-line-qty")).toHaveText("2.5");
    await expect(lines.nth(2).getByTestId("invoice-line-total")).toHaveText(rs("833.33"));
    await expect(doc.getByTestId("invoice-total")).toHaveText(rs("5918.33"));
    await expect(doc.getByTestId("invoice-product-count")).toHaveText("5"); // the five lines above, never the quantities
    await expect(doc.getByTestId("invoice-paid")).toHaveText(rs("2000"));
    await expect(doc.getByTestId("invoice-outstanding")).toHaveText(rs("3918.33"));
    await expect(doc.getByTestId("invoice-payment-status")).toHaveText("Partially paid");
    await expect(doc.getByTestId("invoice-shop-profit")).toContainText(rs("881.68"));
    await expect(doc.getByTestId("invoice-shop-profit")).toContainText("estimate");

    // T134: the batch numbers are printed on the A4 invoice (two batches of Sunlight at one price would share a row).
    await expect(lines.first().getByTestId("invoice-line-batch")).toContainText("B-DLV-0001");
    await expect(doc.getByTestId("invoice-order")).toHaveText(ids.order1);
    await expect(doc.getByTestId("invoice-delivered-on")).toBeVisible();
    await expect(doc.getByTestId("invoice-summary-received")).toHaveText(rs("2000"));
    await expect(doc.getByTestId("invoice-summary-method")).toHaveText("Cash");

    // Privacy (FR-INV-04, SRS 5.3): neither the page nor its page data carry internal figures.
    const forbidden = ["Ceylon Traders", "Lanka Soap", "PUR-DLV", "4,401.25", "4401.25", "1,517.08", "1517.08", "180.5", "100.0000", "120.0000", "SECRET-INTERNAL-NOTE", "unit_cost", "unitCost", "cogs", "lineCost", "Gross profit", "Buying"];
    const html = await (await page.request.get(`/deliveries/${ids.inv1}/invoice`)).text();
    const text = await doc.innerText();
    // The 58 mm thermal receipt is built from the same shop-facing data: no internal figures either.
    const receiptHtml = await (await page.request.get(`/deliveries/${ids.inv1}/receipt`)).text();
    expect(receiptHtml).not.toContain("B-DLV-"); // the thermal receipt keeps one row per product and price
    for (const value of forbidden) {
      expect(html, `invoice HTML must not contain ${value}`).not.toContain(value);
      expect(receiptHtml, `receipt HTML must not contain ${value}`).not.toContain(value);
      expect(text).not.toContain(value);
    }

    // Sinhala text renders with the embedded Noto Sans Sinhala font.
    const sinhalaFont = await page.evaluate(async () => {
      await document.fonts.ready;
      return [...document.fonts].some((f) => /noto.?sans.?sinhala/i.test(f.family) && f.status === "loaded");
    });
    expect(sinhalaFont).toBe(true);

    // A4 print and the way to the thermal receipt are offered on screen...
    await expect(v(page.getByRole("button", { name: "Print A4 / Save PDF" }))).toBeVisible();
    await expect(v(page.getByRole("link", { name: "Thermal receipt (58 mm)" }))).toHaveAttribute("href", `/deliveries/${ids.inv1}/receipt`);
    // ...and hidden in the print layout; PDF with the font embedded.
    await page.emulateMedia({ media: "print" });
    await expect(page.getByRole("complementary")).toBeHidden();
    await expect(page.getByRole("banner")).toBeHidden();
    await expect(v(page.getByRole("button", { name: "Print A4 / Save PDF" }))).toHaveCount(0);
    await expect(v(page.getByRole("link", { name: "Thermal receipt (58 mm)" }))).toHaveCount(0);
    const pdf = await page.pdf({ format: "A4", printBackground: true });
    expect(pdf.subarray(0, 4).toString()).toBe("%PDF");
    expect(pdf.toString("latin1")).toMatch(/NotoSansSinhala/);
    if (process.env.E2E_SCREENSHOTS) {
      const { writeFileSync } = await import("node:fs");
      writeFileSync(`${process.env.E2E_SCREENSHOTS}/invoice.pdf`, pdf);
      await page.screenshot({ path: `${process.env.E2E_SCREENSHOTS}/invoice-print.png`, fullPage: true });
      await page.emulateMedia({ media: "screen" });
      await page.screenshot({ path: `${process.env.E2E_SCREENSHOTS}/invoice.png`, fullPage: true });
    }
  });

  test("history keeps its snapshots; the database refuses edits to posted invoices", async ({ page }) => {
    await withTestDb(async (c) => {
      await c.query("UPDATE products SET product_name_en = 'Sunlight Soap New', product_name_si = 'අලුත් සබන්', updated_at = now() WHERE id = $1", [ids.sunlight]);
      await c.query("UPDATE shops SET name = 'Saman Super Stores', updated_at = now() WHERE id = $1", [ids.saman]);
    });
    await login(page);
    await page.goto(`/deliveries/${ids.inv1}/invoice`);
    const doc = v(page.getByTestId("invoice-document"));
    await expect(doc.getByTestId("invoice-shop")).toHaveText("Saman Stores");
    await expect(doc.getByTestId("invoice-line-name").first()).toHaveText("සන්ලයිට් සබන්");
    await expect(doc).not.toContainText("අලුත් සබන්");
    await page.goto(`/deliveries/${ids.inv1}`);
    await expect(v(page.getByTestId("allocation-row")).first()).toContainText("Sunlight Soap");
    await expect(v(page.getByText("Current name"))).toBeVisible();

    const refused = (sql: string) =>
      withTestDb(async (c) => {
        try {
          await c.query(sql);
          return "accepted";
        } catch (error) {
          return (error as Error).message;
        }
      });
    expect(await refused(`UPDATE delivery_lines SET distributor_unit_price = 1 WHERE delivery_id = '${ids.inv1}'`)).toMatch(/append-only/);
    expect(await refused(`DELETE FROM delivery_lines WHERE delivery_id = '${ids.inv1}'`)).toMatch(/append-only/);
    expect(await refused(`UPDATE deliveries SET total_amount = 1 WHERE id = '${ids.inv1}'`)).toMatch(/is posted/);
    expect(await refused(`UPDATE deliveries SET shop_name_snapshot = 'X' WHERE id = '${ids.inv1}'`)).toMatch(/is posted/);
    expect(await refused(`DELETE FROM deliveries WHERE id = '${ids.inv1}'`)).toMatch(/never deleted/);
    expect(await refused("UPDATE stock_batches SET remaining_quantity = -1 WHERE batch_number = 'B-DLV-0001'")).toMatch(/stock_batches_quantities/);
  });

  test("the server re-validates every line: a tampered quantity is refused", async ({ page }) => {
    await login(page);
    await page.goto("/orders/new");
    await v(page.getByRole("button", { name: "Review order" })).click();
    await expect(v(page.getByText("Choose the shop."))).toBeVisible();
    await chooseShop(page, "Nimal", "Nimal Grocery");
    const marie = await addProduct(page, "biscuit", "Marie Biscuit");
    await allocate(marie, { batch: "B-DLV-0003", quantity: "5", price: "95", retail: "110" });
    // Change what the browser sends behind the form's back (35 left in the batch).
    await page.route("**/orders/new**", async (route) => {
      const request = route.request();
      if (request.method() !== "POST" || !request.headers()["next-action"]) return route.continue();
      const body = request.postDataBuffer()!.toString("utf8").replace('\\"quantity\\":\\"5\\"', '\\"quantity\\":\\"999\\"').replace('"quantity":"5"', '"quantity":"999"');
      expect(body).toContain("999");
      return route.continue({ postData: body });
    });
    await review(page);
    await page.getByRole("alertdialog").getByRole("button", { name: "Save order" }).click();
    await expect(v(page.getByText("Only 35 available in batch B-DLV-0003."))).toBeVisible({ timeout: 30_000 });
    await expect(page).toHaveURL(/\/orders\/new/);
    expect(await remaining("B-DLV-0003")).toBe("35.000");
  });

  test("a resubmitted delivery form never delivers twice", async ({ page }) => {
    await login(page);
    await page.goto("/orders/new");
    await chooseShop(page, "Nimal", "Nimal Grocery");
    const marie = await addProduct(page, "biscuit", "Marie Biscuit");
    await allocate(marie, { batch: "B-DLV-0003", quantity: "5", price: "95", retail: "110" });
    await review(page);
    const posted = page.waitForRequest((r) => r.method() === "POST" && Boolean(r.headers()["next-action"]));
    ids.inv2 = await confirm(page);
    const request = await posted;
    const replay = await page.request.post(request.url(), { headers: request.headers(), data: request.postDataBuffer()! });
    expect(replay.status()).toBeLessThan(500);
    const counts = await row<Record<string, string>>(`SELECT count(*)::text AS n, max(payment_status::text) AS payment FROM deliveries WHERE shop_id = $1`, [ids.nimal]);
    expect(counts).toEqual({ n: "1", payment: "UNPAID" });
    expect(await remaining("B-DLV-0003")).toBe("35.000"); // reserved, not taken yet
    expect(await reserved("B-DLV-0003")).toBe("5.000");

    // Delivered with no payment: the stock is taken now and all of it is owed.
    await completeDelivery(page, ids.inv2);
    const done = await row<Record<string, string>>(`SELECT fulfilment_status::text AS f, paid_amount::text AS paid, received_at_delivery::text AS received FROM deliveries WHERE id = $1`, [ids.inv2]);
    expect(done).toEqual({ f: "DELIVERED", paid: "0.00", received: "0.00" });
    expect(await remaining("B-DLV-0003")).toBe("30.000"); // never taken twice
    await page.goto(`/shops/${ids.nimal}`);
    await expect(v(page.getByTestId("shop-outstanding"))).toHaveText(rs("475"));
  });

  test("two people delivering from the same batch at once can't oversell it", async ({ browser }) => {
    const [a, b] = await Promise.all([signedIn(browser), signedIn(browser)]);
    for (const { page } of [a, b]) {
      await page.goto("/orders/new");
      await chooseShop(page, "Saman", "Saman");
      const sunlight = await addProduct(page, "sunlight", "Sunlight Soap");
      await allocate(sunlight, { batch: "B-DLV-0002", quantity: "15", price: "155", retail: "180" }); // 20 left
      await review(page);
    }
    await Promise.all([a, b].map(({ page }) => page.getByRole("alertdialog").getByRole("button", { name: "Save order" }).click()));
    const outcomes = await Promise.all(
      [a.page, b.page].map(async (p) => {
        const saved = v(p.getByTestId("allocation-row"));
        const refused = v(p.getByText(/Only 5 (available|left) in batch B-DLV-0002/));
        await expect(saved.first().or(refused)).toBeVisible({ timeout: 30_000 });
        return (await refused.count()) > 0 ? "refused" : "saved";
      }),
    );
    expect(outcomes.sort()).toEqual(["refused", "saved"]);
    expect(await remaining("B-DLV-0002")).toBe("20.000"); // the saved order only reserves its 15
    expect(await reserved("B-DLV-0002")).toBe("15.000");
    const deliveries = await row<{ n: string }>(
      "SELECT count(*)::text AS n FROM delivery_lines l JOIN stock_batches b ON b.id = l.batch_id WHERE b.batch_number = 'B-DLV-0002' AND l.quantity = 15",
    );
    expect(deliveries.n).toBe("1");
    await Promise.all([a.context.close(), b.context.close()]);
  });
});

test.describe("corrections", () => {
  test("voiding returns every quantity to its original batch, once", async ({ browser }) => {
    const [a, b] = await Promise.all([signedIn(browser), signedIn(browser)]);
    for (const { page } of [a, b]) {
      await page.goto(`/deliveries/${ids.inv1}`);
      await v(page.getByRole("button", { name: "Cancel order" })).click();
      await page.getByRole("dialog").getByLabel("Reason").fill("Wrong shop selected");
    }
    await Promise.all([a, b].map(({ page }) => page.getByRole("dialog").getByRole("button", { name: "Cancel order" }).click()));
    const outcomes = await Promise.all(
      [a.page, b.page].map(async (p) => {
        const done = toast(p, /cancelled\. Its stock went back to the original batches and the sale was reversed/);
        const refused = p.getByRole("dialog").getByText("This order has already been cancelled.");
        await expect(done.or(refused)).toBeVisible({ timeout: 30_000 });
        return (await done.count()) > 0 ? "voided" : "refused";
      }),
    );
    expect(outcomes.sort()).toEqual(["refused", "voided"]);
    await Promise.all([a.context.close(), b.context.close()]);

    // Back to exactly the batches they came from: 40+10, 20+10, 22.5+2.5, 7+3, 30+5.
    expect(await remaining("B-DLV-0001")).toBe("50.000");
    expect(await remaining("B-DLV-0002")).toBe("30.000");
    expect(await remaining("B-DLV-0004")).toBe("25.000");
    expect(await remaining("B-DLV-0005")).toBe("10.000");
    expect(await remaining("B-DLV-0003")).toBe("35.000");
    const after = await row<Record<string, string>>(
      `SELECT d.status::text AS status, d.paid_amount::text AS paid, d.payment_status::text AS payment, d.void_reason AS reason,
              (SELECT count(*)::text FROM stock_movements m JOIN delivery_lines l ON l.id = m.delivery_line_id WHERE l.delivery_id = d.id AND m.movement_type = 'DELIVERY_REVERSAL') AS reversals,
              (SELECT string_agg(b.batch_number || '+' || m.quantity_change::text, ',' ORDER BY l.line_no) FROM stock_movements m JOIN delivery_lines l ON l.id = m.delivery_line_id JOIN stock_batches b ON b.id = m.batch_id WHERE l.delivery_id = d.id AND m.movement_type = 'DELIVERY_REVERSAL') AS returned,
              (SELECT p.status::text FROM customer_payment_allocations a JOIN customer_payments p ON p.id = a.payment_id WHERE a.delivery_id = d.id) AS payment_record,
              (SELECT count(*)::text FROM cashbook_entries e WHERE e.entry_type = 'REVERSAL' AND e.direction = 'OUT' AND e.amount = 2000 AND e.description LIKE '%' || d.invoice_number || '%') AS cash_reversal,
              (SELECT count(*)::text FROM delivery_lines l WHERE l.delivery_id = d.id) AS lines,
              (SELECT count(*)::text FROM audit_logs WHERE entity_id = d.id::text AND action = 'delivery.void') AS audits
       FROM deliveries d WHERE d.id = $1`,
      [ids.inv1],
    );
    expect(after).toEqual({
      status: "VOIDED",
      paid: "0.00",
      payment: "UNPAID",
      reason: "Wrong shop selected",
      reversals: "5",
      returned: "B-DLV-0001+10.000,B-DLV-0002+10.000,B-DLV-0004+2.500,B-DLV-0005+3.000,B-DLV-0003+5.000",
      payment_record: "VOIDED",
      cash_reversal: "1",
      lines: "5", // the original invoice and its lines are kept
      audits: "1",
    });
  });

  test("a voided invoice stays on record and can be copied into a corrected delivery", async ({ page }) => {
    await login(page);
    await page.goto(`/deliveries/${ids.inv1}`);
    await expect(v(page.getByTestId("delivery-voided"))).toContainText("Wrong shop selected");
    await expect(v(page.getByRole("button", { name: "Cancel order" }))).toHaveCount(0);
    await page.goto(`/deliveries/${ids.inv1}/invoice`);
    await expect(v(page.getByTestId("invoice-void"))).toHaveText("VOID");

    await page.goto(`/deliveries/${ids.inv1}`);
    await v(page.getByRole("link", { name: "Copy to new order" })).click();
    await expect(v(page.getByTestId("copied-from"))).toContainText(ids.inv1Number);
    await expect(v(page.getByTestId("delivery-shop"))).toContainText("Saman Super Stores"); // current shop details for the new invoice
    await expect(v(page.getByTestId("delivery-product"))).toHaveCount(4);
    await expect(v(page.getByTestId("delivery-summary")).getByTestId("delivery-total")).toHaveText(rs("5918.33"));
    await review(page);
    ids.inv3 = await confirm(page);
    await expect(v(page.getByTestId("detail-total"))).toHaveText(rs("5918.33"));
    await expect(v(page.getByTestId("detail-payment-pending"))).toBeVisible(); // a new order: nothing owed until delivered
    expect(await remaining("B-DLV-0002")).toBe("30.000");
    expect(await reserved("B-DLV-0002")).toBe("25.000"); // the concurrent order's 15 and this copy's 10
  });
});

test.describe("lists and history", () => {
  test("delivery and invoice lists, filters, and shop and product history show real values", async ({ page }) => {
    await login(page);
    const facts = await row<Record<string, string>>(
      `SELECT (SELECT invoice_number FROM deliveries WHERE id = $1) AS inv3,
              (SELECT invoice_number FROM deliveries WHERE id = $2) AS inv2,
              (SELECT coalesce(sum(total_amount - paid_amount - adjusted_amount), 0)::text FROM deliveries WHERE shop_id = $3 AND status = 'POSTED' AND fulfilment_status = 'DELIVERED') AS saman_due`,
      [ids.inv3, ids.inv2, ids.saman],
    );
    await page.goto(`/deliveries?shop=${ids.saman}`);
    const rows = v(page.getByTestId("delivery-row"));
    await expect(rows).toHaveCount(3); // inv1 (voided), concurrent delivery, corrected copy
    await expect(rows.filter({ hasText: ids.inv1Number })).toContainText("Voided");
    await page.goto(`/deliveries?shop=${ids.saman}&status=VOIDED`);
    await expect(rows).toHaveCount(1);
    await page.goto(`/deliveries?q=${facts.inv2}`);
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText("Nimal Grocery");
    await expect(rows.first()).toContainText("Unpaid");
    await page.goto(`/deliveries?q=Nimal&payment=PAID`);
    await expect(v(page.getByText("No deliveries match your search"))).toBeVisible();
    if (process.env.E2E_SCREENSHOTS) {
      await page.goto(`/deliveries`);
      await page.screenshot({ path: `${process.env.E2E_SCREENSHOTS}/deliveries.png`, fullPage: true });
    }

    // Invoice register: history by product.
    await page.goto(`/invoices?product=${ids.marie}`);
    await expect(rows).toHaveCount(3); // inv1, inv2, inv3
    await expect(rows.filter({ hasText: facts.inv2 }).getByTestId("delivery-row-outstanding")).toHaveText(rs("475"));

    // Shop page: delivery history and the real outstanding balance.
    await page.goto(`/shops/${ids.saman}`);
    await expect(v(page.getByTestId("shop-outstanding"))).toHaveText(rs(facts.saman_due));
    const history = v(page.getByTestId("shop-invoice"));
    await expect(history).toHaveCount(3);
    await expect(history.filter({ hasText: facts.inv3 }).getByTestId("shop-invoice-products")).toContainText("Sunlight Soap New × 20 pcs"); // name as it was when inv3 was delivered
    await v(page.getByRole("link", { name: "All invoices for this shop →" })).click();
    await expect(page).toHaveURL(new RegExp(`/invoices\\?shop=${ids.saman}`));
    await expect(rows).toHaveCount(3);

    // Delivery summary tiles equal the database.
    const month = await row<Record<string, string>>(
      `SELECT coalesce(sum(total_amount), 0)::text AS sales, coalesce(sum(total_amount - cogs_amount), 0)::text AS profit, count(*)::text AS n
       FROM deliveries WHERE status = 'POSTED' AND fulfilment_status = 'DELIVERED' AND delivery_date >= date_trunc('month', (now() AT TIME ZONE 'Asia/Colombo'))::date
         AND delivery_date <= (now() AT TIME ZONE 'Asia/Colombo')::date`,
    );
    await page.goto("/deliveries");
    await expect(v(page.getByTestId("dlv-sales-value"))).toHaveText(rs(month.sales));
    await expect(v(page.getByTestId("dlv-profit-value"))).toHaveText(rs(month.profit));
  });

  test("a new shop can be added from the delivery form", async ({ page }) => {
    await login(page);
    await page.goto("/orders/new");
    await v(page.getByRole("link", { name: "+ New shop" })).click();
    await expect(page).toHaveURL(/\/shops\/new\?then=order/);
    await v(page.getByLabel("Shop name")).fill("Kumara Mini Mart");
    await v(page.getByRole("button", { name: "Create shop and continue" })).click();
    await expect(page).toHaveURL(/\/orders\/new\?shop=/);
    await expect(v(page.getByTestId("delivery-shop"))).toContainText("Kumara Mini Mart");
  });

  test("delivery pages require login and fit on a phone", async ({ page }) => {
    await page.goto("/orders/new");
    await expect(page).toHaveURL(/\/login\?next=%2Forders%2Fnew/);
    await page.goto(`/deliveries/${ids.inv3}/invoice`);
    await expect(page).toHaveURL(/\/login/);
    await login(page);
    await page.setViewportSize({ width: 390, height: 844 });
    for (const path of ["/deliveries", "/invoices", "/orders", "/orders/new", `/deliveries/${ids.inv3}`, `/deliveries/${ids.inv3}/edit`, `/deliveries/${ids.inv3}/confirmation`, `/deliveries/${ids.inv1}/invoice`]) {
      await page.goto(path);
      await expect(page.locator('[aria-busy="true"]').filter({ visible: true })).toHaveCount(0);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow, path).toBeLessThanOrEqual(0);
    }
    if (process.env.E2E_SCREENSHOTS) {
      await page.goto("/orders/new");
      await chooseShop(page, "Saman", "Saman");
      const sunlight = await addProduct(page, "sunlight", "Sunlight Soap");
      await allocate(sunlight, { batch: "B-DLV-0001", quantity: "2", price: "150", retail: "175" });
      await page.screenshot({ path: `${process.env.E2E_SCREENSHOTS}/delivery-phone.png`, fullPage: true });
    }
  });
});
