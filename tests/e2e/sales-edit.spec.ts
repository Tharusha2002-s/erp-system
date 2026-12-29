import type { Locator, Page } from "@playwright/test";
import { formatMoney } from "../../lib/format";
import { INTEGRITY_CHECKS, runIntegrityChecks } from "../../lib/integrity/checks";
import { calendarDateIn } from "../../lib/time";
import { queryOne, withTestDb } from "./fixtures/db";
import { completeDelivery, expect, login, test } from "./helpers";

/**
 * Editing a posted delivery invoice (T121), end to end through the real form,
 * server action and database: same invoice id and number, a new revision per
 * edit, stock returned to and taken from the right batches, payments kept,
 * balances and reports following, a failed save rolled back completely.
 *
 * The file name makes it run after purchases / receiving, which expect an
 * empty stock and GRN list.
 *
 * Fixture (received stock, as the GRN workflow writes it):
 *   PUR-EDT-0001  Kithul Soap   50 pcs @ 100  B-EDT-001
 *                 Samba Rice    30 kg  @ 180  B-EDT-002
 *                 Dust Tea      20 pcs @ 200  B-EDT-003
 *   Shops: Edit Shop One, Edit Shop Two
 */

const v = <T extends { filter(o: { visible: boolean }): T }>(locator: T) => locator.filter({ visible: true });
const rs = (value: string | number) => formatMoney(String(value));
const ids: Record<string, string> = {};
const TODAY = calendarDateIn("Asia/Colombo");
const PERIOD = `period=custom&from=${TODAY}&to=${TODAY}`;

async function row<T extends Record<string, unknown>>(sql: string, params: unknown[] = []) {
  return (await queryOne<T>(sql, params))!;
}
const remaining = async (batch: string) => (await row<{ r: string }>("SELECT remaining_quantity::text AS r FROM stock_batches WHERE batch_number = $1", [batch])).r;
const stock = async () => ({ soap: await remaining("B-EDT-001"), rice: await remaining("B-EDT-002"), tea: await remaining("B-EDT-003") });

type InvoiceRow = {
  number: string;
  revision: number;
  status: string;
  total: string;
  cogs: string;
  paid: string;
  payment: string;
  shop_id: string;
  shop: string;
  current: number;
  replaced: number;
  payments: number;
  movements: number;
};
const invoice = (id: string) =>
  row<InvoiceRow>(
    `SELECT d.invoice_number AS number, d.revision, d.status::text AS status, d.total_amount::text AS total, d.cogs_amount::text AS cogs, d.paid_amount::text AS paid,
            d.payment_status::text AS payment, d.shop_id::text AS shop_id, d.shop_name_snapshot AS shop,
            (SELECT count(*)::int FROM delivery_lines l WHERE l.delivery_id = d.id AND l.replaced_at IS NULL) AS current,
            (SELECT count(*)::int FROM delivery_lines l WHERE l.delivery_id = d.id AND l.replaced_at IS NOT NULL) AS replaced,
            (SELECT count(*)::int FROM customer_payment_allocations a WHERE a.delivery_id = d.id) AS payments,
            (SELECT count(*)::int FROM stock_movements m JOIN delivery_lines l ON l.id = m.delivery_line_id WHERE l.delivery_id = d.id) AS movements
     FROM deliveries d WHERE d.id = $1`,
    [id],
  );
const outstanding = async (shopId: string) =>
  (await row<{ o: string }>("SELECT COALESCE(sum(total_amount - paid_amount - adjusted_amount), 0)::numeric(14,2)::text AS o FROM deliveries WHERE shop_id = $1 AND status = 'POSTED' AND fulfilment_status = 'DELIVERED'", [shopId])).o;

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

async function allocate(group: Locator, a: { batch: string; quantity: string; price: string; retail: string }) {
  const batch = group.getByTestId("delivery-batch").filter({ hasText: a.batch });
  await batch.getByRole("checkbox", { name: new RegExp(`Take from batch ${a.batch}\\b`) }).check();
  await batch.getByLabel(/^Quantity/).fill(a.quantity);
  await batch.getByLabel("Your price / unit").fill(a.price);
  await batch.getByLabel("Shop retail price / unit").fill(a.retail);
}

async function deliver(page: Page, shop: string, lines: { product: string; batch: string; quantity: string; price: string; retail: string }[]) {
  await page.goto("/orders/new");
  await chooseShop(page, shop);
  for (const line of lines) await allocate(await addProduct(page, line.product), line);
  await v(page.getByRole("button", { name: "Review order" })).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Save order" }).click();
  await expect(page).toHaveURL(/\/deliveries\/[0-9a-f-]{36}(\?|$)/, { timeout: 30_000 });
  const id = page.url().match(/deliveries\/([0-9a-f-]{36})/)![1];
  // T134: collected, then delivered (no payment): the invoice joins the shop's balance.
  await completeDelivery(page, id);
  return id;
}

async function openEdit(page: Page, id: string) {
  await page.goto(`/deliveries/${id}/edit`);
  await expect(v(page.getByTestId("editing-banner"))).toBeVisible();
}

/** Reviews and saves the edit; returns the review dialog's "before" and "new" totals. */
async function saveEdit(page: Page, id: string, reason: string) {
  await v(page.getByLabel("Reason for the change")).fill(reason);
  await v(page.getByRole("button", { name: "Review changes" })).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toBeVisible();
  const totals = { before: await dialog.getByTestId("review-total-before").innerText(), after: await dialog.getByTestId("review-total").innerText() };
  await dialog.getByRole("button", { name: "Save changes" }).click();
  // Back on the invoice page (the notice toast removes ?notice=… from the address once shown).
  await expect(page).toHaveURL(new RegExp(`/deliveries/${id}(\\?|$)`), { timeout: 30_000 });
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Invoice updated." })).toBeVisible();
  return totals;
}

// ------------------------------------------------------------------ fixture ---

test.describe.configure({ mode: "serial", timeout: 180_000 });

test.beforeAll(async () => {
  await withTestDb(async (client) => {
    const one = async (sql: string, params: unknown[] = []) => (await client.query<{ id: string }>(sql, params)).rows[0].id;
    const owner = await one("SELECT id FROM users LIMIT 1");
    const pcs = await one("SELECT id FROM units WHERE symbol = 'pcs'");
    const kg = await one("SELECT id FROM units WHERE symbol = 'kg'");
    const supplier = await one("INSERT INTO suppliers (id, name, updated_at) VALUES (gen_random_uuid(), 'Edit Test Supplier', now()) RETURNING id");
    const product = (name: string, si: string | null, sku: string, unit: string) =>
      one("INSERT INTO products (id, product_name_en, product_name_si, sku, unit_id, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, $4, now()) RETURNING id", [name, si, sku, unit]);
    ids.soap = await product("Kithul Soap", "කිතුල් සබන්", "EDT-SOAP", pcs);
    ids.rice = await product("Samba Rice", "සම්බා සහල්", "EDT-RICE", kg);
    ids.tea = await product("Dust Tea", null, "EDT-TEA", pcs);
    const shop = (name: string) => one("INSERT INTO shops (id, name, owner_name, city, updated_at) VALUES (gen_random_uuid(), $1, 'Owner', 'Matale', now()) RETURNING id", [name]);
    ids.shopOne = await shop("Edit Shop One");
    ids.shopTwo = await shop("Edit Shop Two");

    // purchase -> lines -> ACTIVE batches -> confirmed GRN -> GRN_RECEIPT movements
    const purchase = await one(
      "INSERT INTO purchases (id, purchase_number, supplier_id, purchase_date, total_amount, status, payment_status, created_by_id, updated_at) VALUES (gen_random_uuid(), 'PUR-EDT-0001', $1, CURRENT_DATE - 2, 14400, 'RECEIVED', 'UNPAID', $2, now()) RETURNING id",
      [supplier, owner],
    );
    const grn = await one(
      "INSERT INTO goods_received_notes (id, grn_number, purchase_id, supplier_id, received_at, received_by_id, status, confirmed_at, updated_at) VALUES (gen_random_uuid(), 'GRN-EDT-0001', $1, $2, now() - interval '1 day', $3, 'CONFIRMED', now() - interval '1 day', now()) RETURNING id",
      [purchase, supplier, owner],
    );
    const lines: [string, string, string, string, string, string][] = [
      [ids.soap, "Kithul Soap", "Piece", "50", "100.0000", "B-EDT-001"],
      [ids.rice, "Samba Rice", "Kilogram", "30", "180.0000", "B-EDT-002"],
      [ids.tea, "Dust Tea", "Piece", "20", "200.0000", "B-EDT-003"],
    ];
    let lineNo = 0;
    for (const [productId, name, unitName, qty, cost, batchNumber] of lines) {
      lineNo++;
      const lineTotal = (Number(qty) * Number(cost)).toFixed(2);
      const purchaseLine = await one(
        "INSERT INTO purchase_lines (id, purchase_id, line_no, product_id, quantity, received_quantity, unit_cost, recommended_unit_price, line_total, product_name_en_snapshot, unit_name_snapshot) VALUES (gen_random_uuid(), $1, $2, $3, $4, $4, $5, 0, $6, $7, $8) RETURNING id",
        [purchase, lineNo, productId, qty, cost, lineTotal, name, unitName],
      );
      const batch = await one(
        "INSERT INTO stock_batches (id, batch_number, purchase_line_id, product_id, supplier_id, unit_cost, recommended_unit_price, initial_quantity, remaining_quantity, status, first_received_at, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, 0, $6, $6, 'ACTIVE', now() - interval '1 day', now()) RETURNING id",
        [batchNumber, purchaseLine, productId, supplier, cost, qty],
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

test.describe("editing a delivery invoice", () => {
  test("1. the selling price: same number, new revision, totals change, stock doesn't", async ({ page }) => {
    await login(page);
    ids.a = await deliver(page, "Edit Shop One", [
      { product: "Kithul Soap", batch: "B-EDT-001", quantity: "10", price: "150", retail: "175" },
      { product: "Samba Rice", batch: "B-EDT-002", quantity: "5", price: "250", retail: "300" },
    ]);
    const created = await invoice(ids.a);
    ids.number = created.number;
    expect(created).toMatchObject({ revision: 1, total: "2750.00", cogs: "1900.00", current: 2, replaced: 0 });
    expect(await stock()).toEqual({ soap: "40.000", rice: "25.000", tea: "20.000" });

    // Edit is offered on the invoice page and in the list.
    await expect(v(page.getByRole("link", { name: "Edit invoice" }))).toHaveAttribute("href", `/deliveries/${ids.a}/edit`);
    await page.goto(`/deliveries?q=${ids.number}`);
    await expect(v(page.getByRole("link", { name: `Edit ${ids.number}` }))).toHaveAttribute("href", `/deliveries/${ids.a}/edit`);

    // 1. Selling price: total and profit change, stock doesn't.
    await openEdit(page, ids.a);
    await expect(v(page.getByTestId("edit-total-before"))).toHaveText(rs(2750));
    await batchRow(page, "Kithul Soap", "B-EDT-001").getByLabel("Your price / unit").fill("160");
    expect(await saveEdit(page, ids.a, "Agreed price is 160")).toEqual({ before: rs(2750), after: rs(2850) });
    expect(await invoice(ids.a)).toMatchObject({ number: ids.number, revision: 2, total: "2850.00", cogs: "1900.00", current: 2, replaced: 2 });
    expect(await stock()).toEqual({ soap: "40.000", rice: "25.000", tea: "20.000" });
    await expect(v(page.getByTestId("delivery-edited"))).toContainText("(revision 2)");
    await expect(v(page.getByTestId("delivery-history-entry"))).toHaveCount(1);
    await expect(v(page.getByTestId("delivery-history-entry")).first()).toContainText("Agreed price is 160");
    await expect(v(page.getByTestId("delivery-history-total")).first()).toHaveText(`${rs(2750)} → ${rs(2850)}`);
  });

  test("2-3. a quantity up and a quantity down: only the difference leaves or returns to the batch", async ({ page }) => {
    await login(page);

    // 2. Quantity up: the extra 5 leave the soap batch.
    await openEdit(page, ids.a);
    await expect(batchRow(page, "Kithul Soap", "B-EDT-001").getByTestId("delivery-batch-available")).toHaveText("50 pcs available"); // 40 left + 10 on this invoice
    await batchRow(page, "Kithul Soap", "B-EDT-001").getByLabel(/^Quantity/).fill("15");
    await saveEdit(page, ids.a, "Shop took 5 more");
    expect(await invoice(ids.a)).toMatchObject({ number: ids.number, revision: 3, total: "3650.00", cogs: "2400.00", current: 2 });
    expect(await stock()).toEqual({ soap: "35.000", rice: "25.000", tea: "20.000" });

    // 3. Quantity down: 3 kg of rice go back to their batch.
    await openEdit(page, ids.a);
    await batchRow(page, "Samba Rice", "B-EDT-002").getByLabel(/^Quantity/).fill("2");
    await saveEdit(page, ids.a, "Returned 3 kg");
    expect(await invoice(ids.a)).toMatchObject({ revision: 4, total: "2900.00", cogs: "1860.00", current: 2 });
    expect(await stock()).toEqual({ soap: "35.000", rice: "28.000", tea: "20.000" });

  });

  test("4-5. a product removed and a product added: its whole stock returns / is taken", async ({ page }) => {
    await login(page);
    // 4. A product removed: all of its stock is restored.
    await openEdit(page, ids.a);
    await v(page.getByRole("button", { name: "Remove Samba Rice" })).click();
    await saveEdit(page, ids.a, "Rice not delivered");
    expect(await invoice(ids.a)).toMatchObject({ revision: 5, total: "2400.00", cogs: "1500.00", current: 1 });
    expect(await stock()).toEqual({ soap: "35.000", rice: "30.000", tea: "20.000" });

    // 5. A product added: its stock is taken.
    await openEdit(page, ids.a);
    await allocate(await addProduct(page, "Dust Tea"), { batch: "B-EDT-003", quantity: "4", price: "300", retail: "350" });
    await saveEdit(page, ids.a, "Tea added");
    expect(await invoice(ids.a)).toMatchObject({ number: ids.number, revision: 6, total: "3600.00", cogs: "2300.00", current: 2 });
    expect(await stock()).toEqual({ soap: "35.000", rice: "30.000", tea: "16.000" });

  });

  test("12, 14. not enough stock is refused, an unchanged save is refused, the shop's documents show the current lines", async ({ page }) => {
    await login(page);
    // 12. Not enough stock: never more than what is left plus what the invoice holds (35 + 15 = 50).
    await openEdit(page, ids.a);
    const soap = batchRow(page, "Kithul Soap", "B-EDT-001");
    await expect(soap.getByTestId("delivery-batch-available")).toHaveText("50 pcs available");
    await soap.getByLabel(/^Quantity/).fill("51");
    await expect(soap).toContainText("Only 50 pcs available in this batch.");
    await v(page.getByLabel("Reason for the change")).fill("Too many");
    await v(page.getByRole("button", { name: "Review changes" })).click();
    await expect(v(page.getByRole("alert")).first()).toContainText("Only 50 pcs available");
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    expect((await invoice(ids.a)).revision).toBe(6);

    // Saving with nothing changed is refused, not recorded as an edit.
    await openEdit(page, ids.a);
    await saveEditExpectingError(page, "No change", /Nothing changed/);
    expect((await invoice(ids.a)).revision).toBe(6);

    // 14. The shop's documents show the current lines only, under the same number, with no "revised" mark.
    await page.goto(`/deliveries/${ids.a}/invoice`);
    const doc = v(page.getByTestId("invoice-document"));
    await expect(doc.getByTestId("invoice-number")).toHaveText(ids.number);
    await expect(doc.getByTestId("invoice-line-name")).toHaveText(["කිතුල් සබන්", "Dust Tea"]);
    await expect(doc.getByTestId("invoice-total")).toHaveText(rs(3600));
    await expect(doc.getByTestId("invoice-product-count")).toHaveText("2"); // recalculated by the edits (2 -> 1 -> 2 lines)
    await expect(doc).not.toContainText(/revis/i);
    await page.goto(`/deliveries/${ids.a}/receipt`);
    await expect(v(page.getByTestId("receipt-total"))).toHaveText(rs(3600));
  });

  test("a save that fails half-way changes nothing: invoice, lines, stock and movements roll back", async ({ page }) => {
    // Inject a failure at the very last step (the invoice update), after the stock has moved.
    await withTestDb((c) =>
      c.query(`CREATE FUNCTION e2e_fail_invoice_edit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'injected failure'; END; $$;
               CREATE TRIGGER e2e_fail_invoice_edit BEFORE UPDATE ON deliveries FOR EACH ROW WHEN (NEW.revision <> OLD.revision) EXECUTE FUNCTION e2e_fail_invoice_edit();`),
    );
    try {
      const before = { invoice: await invoice(ids.a), stock: await stock() };
      await login(page);
      await openEdit(page, ids.a);
      await batchRow(page, "Kithul Soap", "B-EDT-001").getByLabel(/^Quantity/).fill("20");
      await saveEditExpectingError(page, "Should roll back", /Something went wrong/);
      expect(await invoice(ids.a)).toEqual(before.invoice);
      expect(await stock()).toEqual(before.stock);
    } finally {
      await withTestDb((c) => c.query("DROP TRIGGER e2e_fail_invoice_edit ON deliveries; DROP FUNCTION e2e_fail_invoice_edit();"));
    }
  });

  test("partially and fully paid invoices keep their payments; below what is paid, the form shows what comes off", async ({ page }) => {
    await login(page);
    // A partial payment through Collect payment.
    await pay(page, ids.shopOne, ids.number, "1000");
    expect(await invoice(ids.a)).toMatchObject({ paid: "1000.00", payment: "PARTIALLY_PAID", payments: 1 });

    // 7. Edit a partially paid invoice: the payment stays, only the outstanding changes.
    await openEdit(page, ids.a);
    await expect(v(page.getByTestId("edit-payments"))).toContainText(rs(1000));
    await expect(v(page.getByTestId("shop-locked"))).toBeVisible(); // its payment belongs to this shop
    await expect(v(page.getByRole("button", { name: "Change shop" }))).toHaveCount(0);
    await batchRow(page, "Dust Tea", "B-EDT-003").getByLabel(/^Quantity/).fill("2");
    await saveEdit(page, ids.a, "Two tea returned");
    expect(await invoice(ids.a)).toMatchObject({ number: ids.number, revision: 7, total: "3000.00", paid: "1000.00", payment: "PARTIALLY_PAID", payments: 1 });
    await expect(v(page.getByTestId("detail-outstanding"))).toHaveText(rs(2000));
    expect(await stock()).toEqual({ soap: "35.000", rice: "30.000", tea: "18.000" });
    const cash = await row<{ n: number }>(
      "SELECT count(*)::int AS n FROM cashbook_entries e JOIN customer_payment_allocations a ON a.payment_id = e.customer_payment_id WHERE a.delivery_id = $1",
      [ids.a],
    );
    expect(cash.n).toBe(1); // no duplicate money

    // Below what is paid (T129): 1 soap @ 160 + 2 tea @ 300 = 760 against 1,000 paid. The form shows
    // that 240 would come off the paid amount (handed back); leaving without saving changes nothing.
    // (Saving such an edit is covered end to end by sales-edit-paid.spec.ts.)
    await openEdit(page, ids.a);
    await batchRow(page, "Kithul Soap", "B-EDT-001").getByLabel(/^Quantity/).fill("1");
    await expect(v(page.getByTestId("edit-paid-excess"))).toHaveText(rs(240));
    await expect(v(page.getByTestId("delivery-outstanding"))).toHaveText(rs(0));
    await page.goto(`/deliveries/${ids.a}`);
    expect(await invoice(ids.a)).toMatchObject({ revision: 7, total: "3000.00", paid: "1000.00", payments: 1 });

    // 8. Fully paid, then edited upwards: partially paid again, with just the difference outstanding.
    await pay(page, ids.shopOne, ids.number, "2000");
    expect(await invoice(ids.a)).toMatchObject({ paid: "3000.00", payment: "PAID", payments: 2 });
    await openEdit(page, ids.a);
    await batchRow(page, "Kithul Soap", "B-EDT-001").getByLabel(/^Quantity/).fill("16");
    await saveEdit(page, ids.a, "One more soap");
    expect(await invoice(ids.a)).toMatchObject({ number: ids.number, revision: 8, total: "3160.00", cogs: "2000.00", paid: "3000.00", payment: "PARTIALLY_PAID", payments: 2 });
    expect(await outstanding(ids.shopOne)).toBe("160.00");
    expect(await stock()).toEqual({ soap: "34.000", rice: "30.000", tea: "18.000" });
  });

  test("the shop of an unpaid invoice can change; both shops' balances follow", async ({ page }) => {
    await login(page);
    ids.b = await deliver(page, "Edit Shop One", [{ product: "Dust Tea", batch: "B-EDT-003", quantity: "1", price: "300", retail: "350" }]);
    ids.numberB = (await invoice(ids.b)).number;
    expect(await outstanding(ids.shopOne)).toBe("460.00");
    expect(await outstanding(ids.shopTwo)).toBe("0.00");

    // 6. Change the shop.
    await openEdit(page, ids.b);
    await v(page.getByRole("button", { name: "Change shop" })).click();
    await chooseShop(page, "Edit Shop Two");
    await saveEdit(page, ids.b, "Delivered to the other shop");
    expect(await invoice(ids.b)).toMatchObject({ number: ids.numberB, revision: 2, shop_id: ids.shopTwo, shop: "Edit Shop Two", total: "300.00" });
    // 10. Shop balances.
    expect(await outstanding(ids.shopOne)).toBe("160.00");
    expect(await outstanding(ids.shopTwo)).toBe("300.00");
    await page.goto(`/deliveries/${ids.b}/invoice`);
    await expect(v(page.getByTestId("invoice-shop"))).toHaveText("Edit Shop Two");
    expect(await stock()).toEqual({ soap: "34.000", rice: "30.000", tea: "17.000" });
  });

  test("sales and profit reports count each edited invoice once, at its current lines", async ({ page }) => {
    await login(page);
    // 11. Shop One: INV A only (16 soap @ 160 + 2 tea @ 300 = 3,160; cost 1,600 + 400 = 2,000).
    await page.goto(`/reports/view?report=sales-trend&${PERIOD}&grain=day&shop=${ids.shopOne}`);
    await expect(v(page.getByTestId("report-total-sales"))).toHaveText(rs(3160));
    await page.goto(`/reports/view?report=profit-by-product&${PERIOD}&shop=${ids.shopOne}`);
    await expect(v(page.getByTestId("report-total-profit"))).toHaveText(rs(1160));
    // Shop Two: the moved invoice (1 tea @ 300, cost 200).
    await page.goto(`/reports/view?report=sales-trend&${PERIOD}&grain=day&shop=${ids.shopTwo}`);
    await expect(v(page.getByTestId("report-total-sales"))).toHaveText(rs(300));
    await page.goto(`/reports/view?report=profit-by-product&${PERIOD}&shop=${ids.shopTwo}`);
    await expect(v(page.getByTestId("report-total-profit"))).toHaveText(rs(100));
  });

  test("voiding an edited invoice returns only its current lines; the database refuses direct changes; every rule holds", async ({ page }) => {
    await login(page);
    await page.goto(`/deliveries/${ids.b}`);
    await v(page.getByRole("button", { name: "Cancel order" })).click();
    await page.getByRole("dialog").getByLabel("Reason").fill("Not delivered after all");
    await page.getByRole("dialog").getByRole("button", { name: "Cancel order" }).click();
    await expect(page.locator("[data-sonner-toast]").filter({ hasText: /cancelled\. Its stock went back to the original batches/ })).toBeVisible({ timeout: 30_000 });
    expect((await invoice(ids.b)).status).toBe("VOIDED");
    await page.goto(`/deliveries/${ids.b}`);
    await expect(v(page.getByTestId("delivery-voided"))).toBeVisible();
    expect(await stock()).toEqual({ soap: "34.000", rice: "30.000", tea: "18.000" }); // the 1 tea it held, once
    await page.goto(`/deliveries/${ids.b}/edit`);
    await expect(v(page.getByTestId("edit-voided"))).toBeVisible();
    await page.goto(`/deliveries/${ids.b}`);
    await expect(v(page.getByRole("link", { name: "Edit invoice" }))).toHaveCount(0);

    const refused = (sql: string) =>
      withTestDb(async (c) => {
        try {
          await c.query(sql);
          return "accepted";
        } catch (error) {
          return (error as Error).message;
        }
      });
    expect(await refused(`UPDATE deliveries SET total_amount = 1 WHERE id = '${ids.a}'`)).toMatch(/is posted/);
    expect(await refused(`UPDATE deliveries SET revision = revision + 2, edited_at = now() WHERE id = '${ids.a}'`)).toMatch(/raises the revision by one/);
    expect(await refused(`UPDATE deliveries SET revision = revision + 1, edited_at = now() WHERE id = '${ids.b}'`)).toMatch(/raises the revision by one/); // voided
    expect(await refused(`UPDATE delivery_lines SET quantity = 1 WHERE delivery_id = '${ids.a}' AND replaced_at IS NOT NULL`)).toMatch(/append-only/);
    expect(await refused(`UPDATE delivery_lines SET replaced_at = now() WHERE delivery_id = '${ids.a}' AND replaced_at IS NOT NULL`)).toMatch(/append-only/);
    expect(await refused(`UPDATE delivery_lines SET replaced_at = now(), quantity = 99 WHERE delivery_id = '${ids.a}' AND replaced_at IS NULL`)).toMatch(/append-only/);
    expect(await refused(`DELETE FROM delivery_lines WHERE delivery_id = '${ids.a}'`)).toMatch(/append-only/);

    // Every integrity rule holds for these invoices (rows of this spec's direct-SQL fixture excepted).
    const results = await withTestDb((client) => runIntegrityChecks((sql) => client.query(sql)));
    expect(results).toHaveLength(INTEGRITY_CHECKS.length);
    const ours = new Set([ids.number, ids.numberB]);
    const broken = results.flatMap(({ check, violations }) => violations.filter((r) => Object.values(r).some((value) => ours.has(String(value)))).map((r) => ({ id: check.id, r })));
    expect(broken).toEqual([]);
  });
});

async function saveEditExpectingError(page: Page, reason: string, message: RegExp) {
  await v(page.getByLabel("Reason for the change")).fill(reason);
  await v(page.getByRole("button", { name: "Review changes" })).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Save changes" }).click();
  await expect(v(page.getByRole("alert")).first()).toContainText(message, { timeout: 30_000 });
  await expect(page).toHaveURL(/\/edit$/);
}

async function pay(page: Page, shopId: string, number: string, amount: string) {
  await page.goto(`/payments/collect?shop=${shopId}`);
  await v(page.getByRole("checkbox", { name: `Pay ${number}` })).check();
  await v(page.getByLabel(`Amount for ${number}`)).fill(amount);
  await v(page.getByLabel("Payment amount")).fill(amount);
  await v(page.getByRole("button", { name: "Review payment" })).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Confirm payment" }).click();
  await expect(page).toHaveURL(/\/payments\/received\/[0-9a-f-]{36}/, { timeout: 30_000 });
}
