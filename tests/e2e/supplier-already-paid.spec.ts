import type { Page } from "@playwright/test";
import { formatMoney } from "../../lib/format";
import { INTEGRITY_CHECKS, runIntegrityChecks } from "../../lib/integrity/checks";
import { calendarDateIn } from "../../lib/time";
import { queryOne, withTestDb } from "./fixtures/db";
import { expect, login, test } from "./helpers";

/**
 * "Already paid" purchases (T122): goods bought and paid for outside the ERP
 * before they were recorded, entered with the normal purchase form. The
 * purchase is fully paid and nothing is owed, without any supplier payment,
 * cash, Money Out or cashbook entry; the normal GRN adds the stock.
 *
 * The owner's scenario: cash Rs. 400,000; goods worth Rs. 180,000 already
 * paid for. Afterwards stock value is up Rs. 180,000; cash, Money Out, the
 * supplier's balance and the payments are unchanged.
 *
 * Runs near the end of the suite (file name): purchases / receiving expect an
 * empty stock and GRN list.
 */

const v = <T extends { filter(o: { visible: boolean }): T }>(locator: T) => locator.filter({ visible: true });
const toast = (page: Page, text: string | RegExp) => page.locator("[data-sonner-toast]").filter({ hasText: text });
const rs = (value: string | number) => formatMoney(String(value));
const ids: Record<string, string> = {};
const TODAY = calendarDateIn("Asia/Colombo");

async function row<T extends Record<string, unknown>>(sql: string, params: unknown[] = []) {
  return (await queryOne<T>(sql, params))!;
}

/** Everything money: cash in / out / balance, cashbook rows, supplier payments. */
const money = () =>
  row<{ cash_in: string; cash_out: string; cash: string; cashbook_rows: number; supplier_payments: number }>(
    `SELECT COALESCE(sum(amount) FILTER (WHERE direction = 'IN' AND entry_type <> 'REVERSAL' AND NOT EXISTS (SELECT 1 FROM cashbook_entries r WHERE r.reversal_of_id = e.id)), 0)::text AS cash_in,
            COALESCE(sum(amount) FILTER (WHERE direction = 'OUT' AND entry_type <> 'REVERSAL' AND NOT EXISTS (SELECT 1 FROM cashbook_entries r WHERE r.reversal_of_id = e.id)), 0)::text AS cash_out,
            COALESCE(sum(CASE WHEN direction = 'IN' THEN amount ELSE -amount END), 0)::text AS cash,
            count(*)::int AS cashbook_rows,
            (SELECT count(*)::int FROM supplier_payments) AS supplier_payments
     FROM cashbook_entries e`,
  );
/** The supplier's payable (what we owe) and the value of the stock in its batches. */
const supplier = () =>
  row<{ owed: string; stock_value: string }>(
    `SELECT (SELECT COALESCE(sum(total_amount - paid_amount - adjusted_amount), 0) FROM purchases WHERE supplier_id = $1 AND status IN ('ORDERED', 'PARTIALLY_RECEIVED', 'RECEIVED'))::numeric(14,2)::text AS owed,
            (SELECT COALESCE(sum(round(remaining_quantity * unit_cost, 2)), 0) FROM stock_batches WHERE supplier_id = $1 AND status = 'ACTIVE')::numeric(14,2)::text AS stock_value`,
    [ids.supplier],
  );
const purchase = (id: string) =>
  row<{ number: string; status: string; payment: string; total: string; paid: string; adjusted: string; posted: string; voided: string }>(
    `SELECT p.purchase_number AS number, p.status::text AS status, p.payment_status::text AS payment, p.total_amount::text AS total, p.paid_amount::text AS paid,
            p.adjusted_amount::text AS adjusted,
            COALESCE(string_agg(a.amount::text, ',' ORDER BY a.created_at) FILTER (WHERE a.type = 'PAID_BEFORE_SYSTEM' AND a.status = 'POSTED'), '') AS posted,
            COALESCE(string_agg(a.amount::text, ',' ORDER BY a.created_at) FILTER (WHERE a.type = 'PAID_BEFORE_SYSTEM' AND a.status = 'VOIDED'), '') AS voided
     FROM purchases p LEFT JOIN purchase_adjustments a ON a.purchase_id = p.id WHERE p.id = $1 GROUP BY p.id`,
    [id],
  );

// ------------------------------------------------------------- form helpers ---

async function addProduct(page: Page, name: string) {
  await v(page.getByRole("combobox", { name: "Search products to add" })).fill(name);
  await v(page.getByRole("option", { name: new RegExp(`^${name}`) })).click();
}

function line(page: Page, product: string) {
  const item = v(page.getByTestId("purchase-line")).filter({ hasText: new RegExp(`\\d+\\. ${product}`) });
  return { quantity: item.getByLabel(/^Quantity/), cost: item.getByLabel("Buying price / unit") };
}

/** A new purchase from the normal form, filled in but not yet submitted. */
async function newPurchase(page: Page, lines: [string, string, string][]) {
  await page.goto("/purchases/new");
  await v(page.getByRole("combobox", { name: "Supplier", exact: true })).selectOption({ label: "Heritage Traders" });
  for (const [product, quantity, cost] of lines) {
    await addProduct(page, product);
    await line(page, product).quantity.fill(quantity);
    await line(page, product).cost.fill(cost);
  }
}

const purchaseIdFromUrl = (page: Page) => page.url().match(/purchases\/([0-9a-f-]{36})/)![1];

// ------------------------------------------------------------------ fixture ---

test.describe.configure({ mode: "serial", timeout: 180_000 });

test.beforeAll(async () => {
  await withTestDb(async (client) => {
    const one = async (sql: string, params: unknown[] = []) => (await client.query<{ id: string }>(sql, params)).rows[0].id;
    const pcs = await one("SELECT id FROM units WHERE symbol = 'pcs'");
    const kg = await one("SELECT id FROM units WHERE symbol = 'kg'");
    ids.supplier = await one("INSERT INTO suppliers (id, name, updated_at) VALUES (gen_random_uuid(), 'Heritage Traders', now()) RETURNING id");
    const product = (name: string, sku: string, unit: string) =>
      one("INSERT INTO products (id, product_name_en, sku, unit_id, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, now()) RETURNING id", [name, sku, unit]);
    ids.rice = await product("Heritage Rice", "HRT-RICE", kg);
    ids.oil = await product("Heritage Oil", "HRT-OIL", pcs);
    ids.soap = await product("Heritage Soap", "HRT-SOAP", pcs);
  });
});

// ------------------------------------------------------------------- tests ---

test.describe("already paid purchases", () => {
  test("a normal credit purchase still becomes a supplier payable (unchanged behaviour)", async ({ page }) => {
    await login(page);
    // The owner's starting cash (a cashbook opening entry; the manual cashbook page was removed in T130).
    await withTestDb((c) =>
      c.query(
        "INSERT INTO cashbook_entries (id, entry_date, direction, entry_type, amount, method, description, created_by_id) VALUES (gen_random_uuid(), CURRENT_DATE, 'IN', 'OPENING_BALANCE', 400000, 'CASH', 'Cash in hand (already-paid test)', (SELECT id FROM users LIMIT 1))",
      ),
    );

    await newPurchase(page, [["Heritage Soap", "10", "500"]]);
    await expect(v(page.getByRole("radio", { name: /^Credit \/ Unpaid/ }))).toBeChecked(); // the default: nothing paid, as before
    await page.getByRole("button", { name: "Place order" }).click();
    await expect(toast(page, "Order placed.")).toBeVisible();
    ids.credit = purchaseIdFromUrl(page);
    expect(await purchase(ids.credit)).toMatchObject({ status: "ORDERED", payment: "UNPAID", total: "5000.00", paid: "0.00", adjusted: "0.00", posted: "" });
    expect(await supplier()).toEqual({ owed: "5000.00", stock_value: "0.00" });
  });

  test("already paid: fully paid, nothing owed, no payment or cash; the GRN adds the stock", async ({ page }) => {
    await login(page);
    const before = await money();

    // The owner's example: Rs. 180,000 of goods paid for before the ERP.
    await newPurchase(page, [
      ["Heritage Rice", "500", "200"],
      ["Heritage Oil", "200", "400"],
    ]);
    await expect(v(page.getByTestId("grand-total"))).toHaveText(rs(180000));
    await v(page.getByRole("radio", { name: /^Already paid \(Paid before ERP\)/ })).check();
    await expect(v(page.getByTestId("already-paid-note"))).toContainText(
      "This purchase was already paid to the supplier before being recorded in the ERP system. No new cash transaction will be recorded.",
    );
    await expect(v(page.getByTestId("already-paid-note"))).toContainText(`The full total (${rs(180000)}) is recorded as paid`);
    await expect(v(page.getByLabel("Amount paid now"))).toHaveCount(0); // no payment fields
    await page.getByRole("button", { name: "Place order" }).click();
    await expect(toast(page, "Order placed.")).toBeVisible();
    ids.paid = purchaseIdFromUrl(page);

    // Fully paid by a separate "paid before the ERP" settlement - not a payment.
    expect(await purchase(ids.paid)).toMatchObject({ status: "ORDERED", payment: "PAID", total: "180000.00", paid: "0.00", adjusted: "180000.00", posted: "180000.00", voided: "" });
    await expect(v(page.getByTestId("purchase-paid"))).toHaveText(rs(0));
    await expect(v(page.getByTestId("purchase-paid-before"))).toContainText(rs(180000));
    await expect(v(page.getByTestId("purchase-paid-before"))).toContainText("No cash payment recorded");
    await expect(v(page.getByTestId("purchase-outstanding"))).toHaveText(rs(0));
    await expect(page.getByTestId("purchase-payments")).toHaveCount(0);
    expect(await money()).toEqual(before);
    expect(await supplier()).toEqual({ owed: "5000.00", stock_value: "0.00" }); // still only the credit purchase

    // The normal GRN adds the stock.
    await page.goto(`/grn/new?purchase=${ids.paid}`);
    const grnLine = (product: string) => v(page.getByTestId("grn-line")).filter({ hasText: new RegExp(`\\d+\\. ${product}`) }).getByLabel("Received now");
    await grnLine("Heritage Rice").fill("500");
    await grnLine("Heritage Oil").fill("200");
    await page.getByRole("button", { name: "Confirm GRN" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Confirm GRN" }).click();
    await expect(page).toHaveURL(/\/grn\/[0-9a-f-]{36}/);
    await expect(toast(page, "GRN confirmed.")).toBeVisible();

    // Stock value up exactly Rs. 180,000; cash, Money Out, payments and the supplier balance unchanged.
    expect(await supplier()).toEqual({ owed: "5000.00", stock_value: "180000.00" });
    expect(await money()).toEqual(before);
    expect(await purchase(ids.paid)).toMatchObject({ status: "RECEIVED", payment: "PAID", paid: "0.00", adjusted: "180000.00" });
    const stock = await row<{ rice: string; oil: string }>(
      "SELECT (SELECT sum(remaining_quantity)::text FROM stock_batches WHERE product_id = $1 AND status = 'ACTIVE') AS rice, (SELECT sum(remaining_quantity)::text FROM stock_batches WHERE product_id = $2 AND status = 'ACTIVE') AS oil",
      [ids.rice, ids.oil],
    );
    expect(stock).toEqual({ rice: "500.000", oil: "200.000" });

    // What the screens say: the supplier is owed only the credit purchase; the cash is untouched.
    await page.goto(`/payments/suppliers/${ids.supplier}`);
    await expect(v(page.getByTestId("supplier-account-outstanding"))).toHaveText(rs(5000));
    await expect(v(page.getByTestId("supplier-paid-before"))).toContainText(rs(180000));
    await page.goto(`/reports/view?report=supplier-statement&supplier=${ids.supplier}&period=custom&from=2020-01-01&to=${TODAY}`);
    await expect(v(page.getByText("Already paid before recording in the ERP (no cash)"))).toBeVisible();
    await page.goto(`/reports/view?report=cashbook&period=custom&from=2020-01-01&to=${TODAY}`);
    await expect(v(page.getByTestId("report-summary-line")).filter({ hasText: "Balance at end" }).first()).toContainText(rs(before.cash));
    await expect(v(page.getByTestId("report-total-out")).first()).toHaveText(rs(before.cash_out));

    // Dashboard KPIs agree with the records (stock value includes these goods; payables exclude them).
    const kpis = await row<{ stock: string; payables: string }>(
      `SELECT (SELECT COALESCE(sum(round(remaining_quantity * unit_cost, 2)), 0) FROM stock_batches WHERE status = 'ACTIVE' AND remaining_quantity > 0)::text AS stock,
              (SELECT COALESCE(sum(total_amount - paid_amount - adjusted_amount), 0) FROM purchases WHERE status IN ('ORDERED', 'PARTIALLY_RECEIVED', 'RECEIVED'))::text AS payables`,
    );
    await page.goto("/dashboard");
    await expect(v(page.getByTestId("kpi-stock-value-value"))).toHaveText(rs(kpis.stock));
    await expect(v(page.getByTestId("kpi-payables-value"))).toHaveText(rs(kpis.payables));
  });

  test("an already paid order placed from a draft, edited (stays fully paid) and cancelled (settlement voided): never any cash", async ({ page }) => {
    await login(page);
    const before = await money();
    await newPurchase(page, [["Heritage Oil", "10", "400"]]);
    await page.getByRole("button", { name: "Save draft" }).click();
    await expect(toast(page, "Purchase saved as a draft.")).toBeVisible();
    ids.draft = purchaseIdFromUrl(page);

    // Place order from the purchase page, choosing Already paid in the dialog.
    await page.getByRole("button", { name: "Place order" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("radio", { name: /Already paid/ }).check();
    await expect(dialog.getByTestId("already-paid-note")).toContainText("Rs. 4000.00");
    await dialog.getByRole("button", { name: "Place order" }).click();
    await expect(toast(page, "Order placed.")).toBeVisible();
    expect(await purchase(ids.draft)).toMatchObject({ status: "ORDERED", payment: "PAID", total: "4000.00", paid: "0.00", adjusted: "4000.00", posted: "4000.00" });

    // Edit: more oil. It stays fully paid at the new total (the settlement is replaced, never duplicated).
    await page.getByRole("link", { name: "Edit" }).click();
    await expect(v(page.getByText(/marked\s+Already paid/))).toBeVisible();
    await line(page, "Heritage Oil").quantity.fill("15");
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(toast(page, "Purchase saved.")).toBeVisible();
    expect(await purchase(ids.draft)).toMatchObject({ payment: "PAID", total: "6000.00", paid: "0.00", adjusted: "6000.00", posted: "6000.00", voided: "4000.00" });
    await expect(v(page.getByTestId("purchase-paid-before"))).toContainText(rs(6000));
    await expect(v(page.getByTestId("purchase-outstanding"))).toHaveText(rs(0));

    // Cancel (the purchase "delete"): its settlement is voided with it; it is kept on record.
    await v(page.getByRole("button", { name: "Cancel purchase" })).click();
    await page.getByRole("dialog").getByLabel("Reason").fill("Entered twice");
    await page.getByRole("dialog").getByRole("button", { name: "Cancel purchase" }).click();
    await expect(toast(page, "Purchase cancelled.")).toBeVisible();
    expect(await purchase(ids.draft)).toMatchObject({ status: "CANCELLED", paid: "0.00", adjusted: "0.00", posted: "", voided: "4000.00,6000.00" });

    expect(await money()).toEqual(before);
    expect(await supplier()).toEqual({ owed: "5000.00", stock_value: "180000.00" });
  });

  test("a double click places one order, not two", async ({ page }) => {
    await login(page);
    const count = async () => (await row<{ n: number }>("SELECT count(*)::int AS n FROM purchases WHERE supplier_id = $1", [ids.supplier])).n;
    const before = await count();
    await newPurchase(page, [["Heritage Soap", "1", "500"]]);
    await v(page.getByRole("radio", { name: /Already paid/ })).check();
    await page.getByRole("button", { name: "Place order" }).dblclick();
    await expect(toast(page, "Order placed.")).toBeVisible();
    await expect.poll(count, { timeout: 5_000 }).toBe(before + 1);
    await page.waitForTimeout(2_000); // a second submission would have landed by now
    expect(await count()).toBe(before + 1);
  });

  test("a partly paid purchase still records its payment and cash (unchanged behaviour); every rule holds", async ({ page }) => {
    await login(page);
    const before = await money();
    await newPurchase(page, [["Heritage Soap", "4", "500"]]);
    await v(page.getByRole("radio", { name: /^Partially paid/ })).check();
    await v(page.getByLabel("Amount paid now")).fill("1500");
    await page.getByRole("button", { name: "Place order" }).click();
    await expect(toast(page, "Order placed.")).toBeVisible();
    const id = purchaseIdFromUrl(page);
    ids.partly = id;
    expect(await purchase(id)).toMatchObject({ payment: "PARTIALLY_PAID", total: "2000.00", paid: "1500.00", adjusted: "0.00", posted: "" });
    const after = await money();
    expect(after.supplier_payments).toBe(before.supplier_payments + 1);
    expect(after.cashbook_rows).toBe(before.cashbook_rows + 1);
    expect(Number(after.cash_out) - Number(before.cash_out)).toBe(1500);

    // Integrity: every rule holds for this supplier's purchases (paid = payments, credited = adjustments, stock = GRNs...).
    const numbers = new Set(
      (await withTestDb(async (c) => (await c.query<{ n: string }>("SELECT purchase_number AS n FROM purchases WHERE supplier_id = $1", [ids.supplier])).rows)).map((r) => r.n),
    );
    const results = await withTestDb((client) => runIntegrityChecks((sql) => client.query(sql)));
    expect(results).toHaveLength(INTEGRITY_CHECKS.length);
    const broken = results.flatMap(({ check, violations }) => violations.filter((r) => Object.values(r).some((value) => numbers.has(String(value)))).map((r) => ({ id: check.id, r })));
    expect(broken).toEqual([]);
  });

  test("existing purchases (e.g. existing stock entered on credit) can be marked as already paid later, and undone; never any cash", async ({ page }) => {
    await login(page);
    // The credit purchase from the first test: its goods are received (existing stock), still unpaid.
    await page.goto(`/grn/new?purchase=${ids.credit}`);
    await v(page.getByTestId("grn-line")).filter({ hasText: /\d+\. Heritage Soap/ }).getByLabel("Received now").fill("10");
    await page.getByRole("button", { name: "Confirm GRN" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Confirm GRN" }).click();
    await expect(toast(page, "GRN confirmed.")).toBeVisible();
    const before = await money();
    expect((await supplier()).owed).toBe("5500.00"); // 5,000 on credit + 500 left on the partly paid one

    // Mark it as already paid.
    await page.goto(`/purchases/${ids.credit}`);
    await v(page.getByRole("button", { name: "Mark as already paid" })).click();
    await expect(page.getByRole("dialog")).toContainText("Rs. 5000.00");
    await page.getByRole("dialog").getByRole("button", { name: "Mark as already paid" }).click();
    await expect(toast(page, /Marked as already paid: Rs\. 5000\.00 settled with no cash payment/)).toBeVisible();
    expect(await purchase(ids.credit)).toMatchObject({ status: "RECEIVED", payment: "PAID", paid: "0.00", adjusted: "5000.00", posted: "5000.00" });
    await page.goto(`/purchases/${ids.credit}`);
    await expect(v(page.getByTestId("purchase-paid-before"))).toContainText(rs(5000));
    await expect(v(page.getByTestId("purchase-outstanding"))).toHaveText(rs(0));
    await expect(v(page.getByRole("button", { name: "Mark as already paid" }))).toHaveCount(0); // nothing left to mark
    expect((await supplier()).owed).toBe("500.00");
    expect(await money()).toEqual(before);

    // Undo (a mistake): owed again, still no cash.
    await v(page.getByRole("button", { name: "Undo already paid" })).click();
    await page.getByRole("dialog").getByLabel("Reason").fill("Was actually bought on credit");
    await page.getByRole("dialog").getByRole("button", { name: "Undo already paid" }).click();
    await expect(toast(page, /Already paid removed: Rs\. 5000\.00 is owed to the supplier again/)).toBeVisible();
    expect(await purchase(ids.credit)).toMatchObject({ payment: "UNPAID", adjusted: "0.00", posted: "", voided: "5000.00" });
    expect((await supplier()).owed).toBe("5500.00");

    // Marked again for good.
    await page.goto(`/purchases/${ids.credit}`);
    await v(page.getByRole("button", { name: "Mark as already paid" })).click();
    await page.getByRole("dialog").getByRole("button", { name: "Mark as already paid" }).click();
    await expect(toast(page, /Marked as already paid/)).toBeVisible();
    expect(await purchase(ids.credit)).toMatchObject({ payment: "PAID", adjusted: "5000.00", posted: "5000.00", voided: "5000.00" });

    // A partly paid purchase: only the rest (500) is marked; the real 1,500 payment stays.
    await page.goto(`/purchases/${ids.partly}`);
    await v(page.getByRole("button", { name: "Mark as already paid" })).click();
    await expect(page.getByRole("dialog")).toContainText("Rs. 500.00");
    await page.getByRole("dialog").getByRole("button", { name: "Mark as already paid" }).click();
    await expect(toast(page, /Marked as already paid: Rs\. 500\.00/)).toBeVisible();
    expect(await purchase(ids.partly)).toMatchObject({ payment: "PAID", total: "2000.00", paid: "1500.00", adjusted: "500.00", posted: "500.00" });

    // Edited (more soap): it stays fully paid; already paid covers the rest after the real payment (3,000 - 1,500).
    await page.goto(`/purchases/${ids.partly}`);
    await page.getByRole("link", { name: "Edit" }).click();
    await line(page, "Heritage Soap").quantity.fill("6");
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(toast(page, "Purchase saved.")).toBeVisible();
    expect(await purchase(ids.partly)).toMatchObject({ payment: "PAID", total: "3000.00", paid: "1500.00", adjusted: "1500.00", posted: "1500.00", voided: "500.00" });

    expect((await supplier()).owed).toBe("0.00");
    expect(await money()).toEqual(before);
    const numbers = new Set(
      (await withTestDb(async (c) => (await c.query<{ n: string }>("SELECT purchase_number AS n FROM purchases WHERE supplier_id = $1", [ids.supplier])).rows)).map((r) => r.n),
    );
    const results = await withTestDb((client) => runIntegrityChecks((sql) => client.query(sql)));
    const broken = results.flatMap(({ check, violations }) => violations.filter((r) => Object.values(r).some((value) => numbers.has(String(value)))).map((r) => ({ id: check.id, r })));
    expect(broken).toEqual([]);
  });
});
