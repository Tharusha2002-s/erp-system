import type { Locator, Page } from "@playwright/test";
import { formatMoney } from "../../lib/format";
import { INTEGRITY_CHECKS, runIntegrityChecks } from "../../lib/integrity/checks";
import { queryOne, withTestDb } from "./fixtures/db";
import { completeDelivery, expect, login, test } from "./helpers";

/**
 * Editing PAID delivery invoices (T129, owner's decisions 28 Dec 2026), end to
 * end through the real form, server action and database:
 *   A  fully paid, raised    -> paid stays, the difference is outstanding
 *   B  fully paid, cut       -> paid follows the new total: the receipt is voided,
 *                               a smaller replacement issued, cash goes down by the
 *                               difference (handed back), nothing counted twice
 *   C  partly paid, raised   -> paid stays, outstanding grows
 *   D  partly paid, cut but still above what was paid -> paid stays
 *      partly paid, cut below what was paid -> paid follows (receipt replaced)
 *   one receipt paying two invoices: only this invoice's share comes off
 * Stock follows every edit (only the difference moves), the shop's balance is
 * recomputed from the invoices and receipts, the business balance never moves,
 * and every integrity rule holds. Runs after purchases / receiving (file name).
 *
 * Fixture (received stock, as the GRN workflow writes it):
 *   PUR-PED-0001  Paid Edit Rice  100 pcs @ 100  B-PED-001
 *                 Paid Edit Oil    50 pcs @ 200  B-PED-002
 *   Shops: Ruwan Paid Stores, Nisha Paid Stores
 */

const v = <T extends { filter(o: { visible: boolean }): T }>(locator: T) => locator.filter({ visible: true });
const rs = (value: string | number) => formatMoney(String(value));
const ids: Record<string, string> = {};
const numbers: Record<string, string> = {};

async function row<T extends Record<string, unknown>>(sql: string, params: unknown[] = []) {
  return (await queryOne<T>(sql, params))!;
}
const remaining = async (batch: string) => (await row<{ r: string }>("SELECT remaining_quantity::text AS r FROM stock_batches WHERE batch_number = $1", [batch])).r;
const invoice = (id: string) =>
  row<{ number: string; revision: number; total: string; paid: string; payment: string }>(
    `SELECT invoice_number AS number, revision, total_amount::text AS total, paid_amount::text AS paid, payment_status::text AS payment FROM deliveries WHERE id = $1`,
    [id],
  );
/** The shop's outstanding from the source records: valid invoices − posted receipts' allocations to them. */
const outstanding = async (shopId: string) =>
  (await row<{ o: string }>(
    `SELECT (COALESCE((SELECT sum(total_amount) FROM deliveries WHERE shop_id = $1 AND status = 'POSTED' AND fulfilment_status = 'DELIVERED'), 0)
           - COALESCE((SELECT sum(a.amount) FROM customer_payment_allocations a JOIN customer_payments p ON p.id = a.payment_id JOIN deliveries d ON d.id = a.delivery_id
                       WHERE p.status = 'POSTED' AND d.shop_id = $1 AND d.status = 'POSTED' AND d.fulfilment_status = 'DELIVERED'), 0))::numeric(14,2)::text AS o`,
    [shopId],
  )).o;
const cash = async () => (await row<{ c: string }>("SELECT COALESCE(sum(CASE WHEN direction = 'IN' THEN amount ELSE -amount END), 0)::numeric(14,2)::text AS c FROM cashbook_entries")).c;
/** The receipts that ever paid this invoice, oldest first. */
const receipts = (deliveryId: string) =>
  withTestDb(async (client) =>
    (
      await client.query<{ id: string; number: string; status: string; amount: string; replaces: string | null; on_invoice: string }>(
        `SELECT p.id, p.receipt_number AS number, p.status::text AS status, p.amount::text AS amount, o.receipt_number AS replaces, a.amount::text AS on_invoice
         FROM customer_payments p JOIN customer_payment_allocations a ON a.payment_id = p.id AND a.delivery_id = $1
         LEFT JOIN customer_payments o ON o.id = p.replaces_payment_id
         ORDER BY p.created_at`,
        [deliveryId],
      )
    ).rows,
  );
const businessEntries = async () => (await row<{ n: number }>("SELECT count(*)::int AS n FROM business_balance_entries")).n;

// ------------------------------------------------------------- form helpers ---

const productGroup = (page: Page, name: string) => v(page.getByTestId("delivery-product")).filter({ hasText: name });
const batchRow = (page: Page, product: string, batch: string) => productGroup(page, product).getByTestId("delivery-batch").filter({ hasText: batch });

async function addProduct(page: Page, name: string): Promise<Locator> {
  await v(page.getByRole("combobox", { name: "Search products" })).fill(name);
  await v(page.getByRole("option", { name: new RegExp(name) })).first().click();
  const group = productGroup(page, name);
  await expect(group.getByTestId("delivery-batch").first()).toBeVisible();
  return group;
}

/** A sale through the real forms (T134): the order collected, then delivered with the amount received. */
async function deliver(page: Page, shop: string, line: { product: string; batch: string; quantity: string; price: string; retail: string }, received: string) {
  await page.goto("/orders/new");
  await v(page.getByRole("combobox", { name: "Search shops" })).fill(shop);
  await v(page.getByRole("option", { name: new RegExp(shop) })).first().click();
  await expect(v(page.getByTestId("delivery-shop"))).toContainText(shop);
  const group = await addProduct(page, line.product);
  const batch = group.getByTestId("delivery-batch").filter({ hasText: line.batch });
  await batch.getByRole("checkbox", { name: new RegExp(`Take from batch ${line.batch}\\b`) }).check();
  await batch.getByLabel(/^Quantity/).fill(line.quantity);
  await batch.getByLabel("Your price / unit").fill(line.price);
  await batch.getByLabel("Shop retail price / unit").fill(line.retail);
  await v(page.getByRole("button", { name: "Review order" })).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Save order" }).click();
  await expect(page).toHaveURL(/\/deliveries\/[0-9a-f-]{36}(\?|$)/, { timeout: 30_000 });
  const id = page.url().match(/deliveries\/([0-9a-f-]{36})/)![1];
  await completeDelivery(page, id, { amount: received });
  return { id, number: (await invoice(id)).number };
}

/** Opens the edit form, sets one batch's quantity, saves with a reason; returns the notice shown. */
async function editQuantity(page: Page, id: string, product: string, batch: string, quantity: string, reason: string) {
  await page.goto(`/deliveries/${id}/edit`);
  await expect(v(page.getByTestId("editing-banner"))).toBeVisible();
  await batchRow(page, product, batch).getByLabel(/^Quantity/).fill(quantity);
  await v(page.getByLabel("Reason for the change")).fill(reason);
  await v(page.getByRole("button", { name: "Review changes" })).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Save changes" }).click();
  await expect(page).toHaveURL(new RegExp(`/deliveries/${id}(\\?|$)`), { timeout: 30_000 });
  const toast = page.locator("[data-sonner-toast]").filter({ hasText: "Invoice updated" });
  await expect(toast).toBeVisible();
  return toast.innerText();
}

/** One Collect payment over several invoices of a shop. */
async function collect(page: Page, shopId: string, parts: { number: string; amount: string }[]) {
  await page.goto(`/payments/collect?shop=${shopId}`);
  let total = 0;
  for (const part of parts) {
    await v(page.getByRole("checkbox", { name: `Pay ${part.number}` })).check();
    await v(page.getByLabel(`Amount for ${part.number}`)).fill(part.amount);
    total += Number(part.amount);
  }
  await v(page.getByLabel("Payment amount")).fill(String(total));
  await v(page.getByRole("button", { name: "Review payment" })).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Confirm payment" }).click();
  await expect(page).toHaveURL(/\/payments\/received\/[0-9a-f-]{36}/, { timeout: 30_000 });
}

// ------------------------------------------------------------------ fixture ---

test.describe.configure({ mode: "serial", timeout: 180_000 });

test.beforeAll(async () => {
  await withTestDb(async (client) => {
    const one = async (sql: string, params: unknown[] = []) => (await client.query<{ id: string }>(sql, params)).rows[0].id;
    const owner = await one("SELECT id FROM users LIMIT 1");
    const pcs = await one("SELECT id FROM units WHERE symbol = 'pcs'");
    const supplier = await one("INSERT INTO suppliers (id, name, updated_at) VALUES (gen_random_uuid(), 'Paid Edit Supplier', now()) RETURNING id");
    ids.rice = await one("INSERT INTO products (id, product_name_en, sku, unit_id, updated_at) VALUES (gen_random_uuid(), 'Paid Edit Rice', 'PED-RICE', $1, now()) RETURNING id", [pcs]);
    ids.oil = await one("INSERT INTO products (id, product_name_en, sku, unit_id, updated_at) VALUES (gen_random_uuid(), 'Paid Edit Oil', 'PED-OIL', $1, now()) RETURNING id", [pcs]);
    ids.ruwan = await one("INSERT INTO shops (id, name, city, updated_at) VALUES (gen_random_uuid(), 'Ruwan Paid Stores', 'Galle', now()) RETURNING id");
    ids.nisha = await one("INSERT INTO shops (id, name, city, updated_at) VALUES (gen_random_uuid(), 'Nisha Paid Stores', 'Kandy', now()) RETURNING id");
    const purchase = await one(
      "INSERT INTO purchases (id, purchase_number, supplier_id, purchase_date, total_amount, status, payment_status, created_by_id, updated_at) VALUES (gen_random_uuid(), 'PUR-PED-0001', $1, CURRENT_DATE - 2, 20000, 'RECEIVED', 'UNPAID', $2, now()) RETURNING id",
      [supplier, owner],
    );
    const grn = await one(
      "INSERT INTO goods_received_notes (id, grn_number, purchase_id, supplier_id, received_at, received_by_id, status, confirmed_at, updated_at) VALUES (gen_random_uuid(), 'GRN-PED-0001', $1, $2, now() - interval '1 day', $3, 'CONFIRMED', now() - interval '1 day', now()) RETURNING id",
      [purchase, supplier, owner],
    );
    let lineNo = 0;
    for (const [productId, name, qty, cost, batchNumber] of [
      [ids.rice, "Paid Edit Rice", "100", "100.0000", "B-PED-001"],
      [ids.oil, "Paid Edit Oil", "50", "200.0000", "B-PED-002"],
    ]) {
      lineNo++;
      const lineTotal = (Number(qty) * Number(cost)).toFixed(2);
      const purchaseLine = await one(
        "INSERT INTO purchase_lines (id, purchase_id, line_no, product_id, quantity, received_quantity, unit_cost, recommended_unit_price, line_total, product_name_en_snapshot, unit_name_snapshot) VALUES (gen_random_uuid(), $1, $2, $3, $4, $4, $5, 0, $6, $7, 'Piece') RETURNING id",
        [purchase, lineNo, productId, qty, cost, lineTotal, name],
      );
      const batch = await one(
        "INSERT INTO stock_batches (id, batch_number, purchase_line_id, product_id, supplier_id, unit_cost, recommended_unit_price, initial_quantity, remaining_quantity, status, first_received_at, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, 0, $6, $6, 'ACTIVE', now() - interval '1 day', now()) RETURNING id",
        [batchNumber, purchaseLine, productId, supplier, cost, qty],
      );
      const grnLine = await one(
        "INSERT INTO grn_lines (id, grn_id, line_no, purchase_line_id, batch_id, product_id, product_name_en_snapshot, unit_name_snapshot, quantity_expected, quantity_received, quantity_accepted, unit_cost, accepted_value) VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6, 'Piece', $7, $7, $7, $8, $9) RETURNING id",
        [grn, lineNo, purchaseLine, batch, productId, name, qty, cost, lineTotal],
      );
      await client.query(
        "INSERT INTO stock_movements (id, batch_id, product_id, movement_type, quantity_change, balance_after, movement_date, grn_line_id, reason, created_by_id) VALUES (gen_random_uuid(), $1, $2, 'GRN_RECEIPT', $3, $3, ((now() - interval '1 day') AT TIME ZONE 'Asia/Colombo')::date, $4, 'fixture receipt', $5)",
        [batch, productId, qty, grnLine, owner],
      );
    }
  });
});

// ------------------------------------------------------------------- tests ---

test.describe("editing paid invoices (T129)", () => {
  test("A: a fully paid invoice raised keeps its payment; the difference is outstanding; no money twice", async ({ page }) => {
    await login(page);
    ids.entries = String(await businessEntries());
    const a = await deliver(page, "Ruwan Paid Stores", { product: "Paid Edit Rice", batch: "B-PED-001", quantity: "10", price: "150", retail: "180" }, "1500");
    ids.a = a.id;
    numbers.a = a.number;
    expect(await invoice(a.id)).toMatchObject({ total: "1500.00", paid: "1500.00", payment: "PAID" });
    const cashBefore = await cash();

    await editQuantity(page, a.id, "Paid Edit Rice", "B-PED-001", "12", "Two more bags delivered");
    expect(await invoice(a.id)).toMatchObject({ revision: 2, total: "1800.00", paid: "1500.00", payment: "PARTIALLY_PAID" });
    await expect(v(page.getByTestId("detail-outstanding"))).toHaveText(rs(300));
    expect(await outstanding(ids.ruwan)).toBe("300.00");
    expect(await cash()).toBe(cashBefore); // no new money
    const r = await receipts(a.id);
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ status: "POSTED", amount: "1500.00", on_invoice: "1500.00" });
    expect(await remaining("B-PED-001")).toBe("88.000"); // only the 2 more left the batch
  });

  test("B: a fully paid invoice cut: paid follows, the receipt is replaced, cash goes down by the difference", async ({ page }) => {
    await login(page);
    const b = await deliver(page, "Ruwan Paid Stores", { product: "Paid Edit Oil", batch: "B-PED-002", quantity: "10", price: "300", retail: "350" }, "3000");
    ids.b = b.id;
    numbers.b = b.number;
    const original = (await receipts(b.id))[0];
    numbers.bOriginal = original.number;
    const cashBefore = await cash();

    const notice = await editQuantity(page, b.id, "Paid Edit Oil", "B-PED-002", "8", "Two tins returned damaged");
    expect(notice).toContain("Invoice updated below what was paid");
    expect(await invoice(b.id)).toMatchObject({ revision: 2, total: "2400.00", paid: "2400.00", payment: "PAID" });
    await expect(v(page.getByTestId("detail-outstanding"))).toHaveText(rs(0));
    const r = await receipts(b.id);
    expect(r).toHaveLength(2);
    expect(r[0]).toMatchObject({ number: original.number, status: "VOIDED", amount: "3000.00" }); // kept on record
    expect(r[1]).toMatchObject({ status: "POSTED", amount: "2400.00", replaces: original.number, on_invoice: "2400.00" });
    numbers.bReplacement = r[1].number;
    expect(Number(await cash())).toBeCloseTo(Number(cashBefore) - 600, 2); // handed back
    const entries = await row<{ n: number; reversals: number }>(
      `SELECT count(*)::int AS n, count(*) FILTER (WHERE r.id IS NOT NULL)::int AS reversals
       FROM cashbook_entries e LEFT JOIN cashbook_entries r ON r.reversal_of_id = e.id
       WHERE e.customer_payment_id IN (SELECT payment_id FROM customer_payment_allocations WHERE delivery_id = $1)`,
      [b.id],
    );
    expect(entries).toEqual({ n: 2, reversals: 1 }); // original (reversed once) + replacement
    expect(await outstanding(ids.ruwan)).toBe("300.00"); // only invoice A's 300
    expect(await remaining("B-PED-002")).toBe("42.000"); // the 2 tins went back to their batch

    // The receipts point at each other; the edit history keeps the reason.
    await page.goto(`/payments/received/${r[1].id}`);
    await expect(v(page.getByTestId("payment-replaces"))).toContainText(original.number);
    await page.goto(`/payments/received/${original.id}`);
    await expect(v(page.getByTestId("payment-replaced-by"))).toHaveText(r[1].number);
    await page.goto(`/deliveries/${b.id}`);
    await expect(v(page.getByTestId("delivery-history-entry")).first()).toContainText("Two tins returned damaged");
    const audit = await row<{ n: number }>("SELECT count(*)::int AS n FROM audit_logs WHERE action = 'payment.replace' AND entity_id = $1 AND reason = 'Two tins returned damaged'", [original.id]);
    expect(audit.n).toBe(1);
  });

  test("C and D: a partly paid invoice raised, cut above what was paid, then cut below it", async ({ page }) => {
    await login(page);
    const c = await deliver(page, "Nisha Paid Stores", { product: "Paid Edit Rice", batch: "B-PED-001", quantity: "10", price: "150", retail: "180" }, "500");
    ids.c = c.id;
    numbers.c = c.number;
    // C: raised to 14 x 150 = 2,100; paid 500; outstanding 1,600.
    await editQuantity(page, c.id, "Paid Edit Rice", "B-PED-001", "14", "Four more bags");
    expect(await invoice(c.id)).toMatchObject({ total: "2100.00", paid: "500.00", payment: "PARTIALLY_PAID" });
    expect(await outstanding(ids.nisha)).toBe("1600.00");
    // D: cut to 5 x 150 = 750, still above the 500 paid: payment untouched, 250 outstanding.
    const cashBefore = await cash();
    await editQuantity(page, c.id, "Paid Edit Rice", "B-PED-001", "5", "Nine bags returned");
    expect(await invoice(c.id)).toMatchObject({ total: "750.00", paid: "500.00", payment: "PARTIALLY_PAID" });
    expect(await outstanding(ids.nisha)).toBe("250.00");
    expect((await receipts(c.id)).map((x) => x.status)).toEqual(["POSTED"]);
    expect(await cash()).toBe(cashBefore);
    // Cut to 3 x 150 = 450, below the 500 paid: paid becomes 450 (receipt replaced), 50 handed back.
    await editQuantity(page, c.id, "Paid Edit Rice", "B-PED-001", "3", "Two more bags returned");
    expect(await invoice(c.id)).toMatchObject({ revision: 4, total: "450.00", paid: "450.00", payment: "PAID" });
    expect(await outstanding(ids.nisha)).toBe("0.00");
    expect((await receipts(c.id)).map((x) => [x.status, x.amount])).toEqual([
      ["VOIDED", "500.00"],
      ["POSTED", "450.00"],
    ]);
    expect(Number(await cash())).toBeCloseTo(Number(cashBefore) - 50, 2);
    // Stock: 100 − 12 (A) − 3 (this invoice now) = 85.
    expect(await remaining("B-PED-001")).toBe("85.000");
  });

  test("one receipt paying two invoices: only the edited invoice's share comes off; the other keeps its payment", async ({ page }) => {
    await login(page);
    const x = await deliver(page, "Nisha Paid Stores", { product: "Paid Edit Oil", batch: "B-PED-002", quantity: "2", price: "300", retail: "350" }, "0");
    const y = await deliver(page, "Nisha Paid Stores", { product: "Paid Edit Oil", batch: "B-PED-002", quantity: "1", price: "300", retail: "350" }, "0");
    numbers.x = x.number;
    numbers.y = y.number;
    await collect(page, ids.nisha, [
      { number: x.number, amount: "600" },
      { number: y.number, amount: "300" },
    ]);
    expect(await invoice(x.id)).toMatchObject({ paid: "600.00", payment: "PAID" });
    const cashBefore = await cash();

    await editQuantity(page, x.id, "Paid Edit Oil", "B-PED-002", "1", "One tin returned");
    expect(await invoice(x.id)).toMatchObject({ total: "300.00", paid: "300.00", payment: "PAID" });
    expect(await invoice(y.id)).toMatchObject({ total: "300.00", paid: "300.00", payment: "PAID" }); // untouched
    const onY = await receipts(y.id);
    expect(onY.map((r) => [r.status, r.amount, r.on_invoice])).toEqual([
      ["VOIDED", "900.00", "300.00"],
      ["POSTED", "600.00", "300.00"], // the replacement still pays Y its 300
    ]);
    expect(Number(await cash())).toBeCloseTo(Number(cashBefore) - 300, 2);
    expect(await outstanding(ids.nisha)).toBe("0.00");
  });

  test("the business balance never moves with sales or edits; every integrity rule holds", async ({ page }) => {
    await login(page);
    expect(String(await businessEntries())).toBe(ids.entries);
    const results = await withTestDb((client) => runIntegrityChecks((sql) => client.query(sql)));
    expect(results).toHaveLength(INTEGRITY_CHECKS.length);
    const ours = new Set(Object.values(numbers));
    const receiptNumbers = await withTestDb(async (client) =>
      (await client.query<{ n: string }>("SELECT p.receipt_number AS n FROM customer_payments p WHERE p.shop_id IN ($1, $2)", [ids.ruwan, ids.nisha])).rows.map((r) => r.n),
    );
    for (const n of receiptNumbers) ours.add(n);
    const broken = results.flatMap(({ check, violations }) => violations.filter((r) => Object.values(r).some((value) => ours.has(String(value)))).map((r) => ({ id: check.id, r })));
    expect(broken).toEqual([]);
    // The shop's balance page agrees with the source records.
    await page.goto(`/shops/${ids.ruwan}`);
    await expect(v(page.getByText(rs(300))).first()).toBeVisible();
  });
});
