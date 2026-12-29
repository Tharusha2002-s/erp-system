import type { Page } from "@playwright/test";
import { formatMoney } from "../../lib/format";
import { INTEGRITY_CHECKS, runIntegrityChecks } from "../../lib/integrity/checks";
import { calendarDateIn } from "../../lib/time";
import { queryOne, withTestDb } from "./fixtures/db";
import { completeDelivery, expect, login, test } from "./helpers";

/**
 * The owner's test cases A-F for purchase payment options (T122), end to end:
 * opening cash Rs. 500,000; A already paid 180,000; B pay now 100,000;
 * C partially paid 40,000 of 100,000; D credit 50,000; E a cash sale of
 * 150,000; F another already paid 50,000. Every purchase is received with the
 * normal GRN. Cash, Money In / Out, the supplier's outstanding, stock value,
 * COGS and gross profit are checked after each step.
 *
 * Other specs' records share the database, so cash and Money In / Out are
 * measured from this spec's start: "cash" below = the cashbook balance minus
 * what it was before the Rs. 500,000 opening entry.
 *
 * The Purchases page shows the business balance (T129/T130; the cashbook page
 * was removed at the owner's request): money actually paid to suppliers and
 * expenses lower it; already paid and credit purchases, sales and the opening
 * cash never move it. The cashbook itself is still checked through SQL and
 * the Cashbook report.
 */

const v = <T extends { filter(o: { visible: boolean }): T }>(locator: T) => locator.filter({ visible: true });
const toast = (page: Page, text: string | RegExp) => page.locator("[data-sonner-toast]").filter({ hasText: text });
const rs = (value: string | number) => formatMoney(String(value));
const ids: Record<string, string> = {};
let base = { cash: 0, in: 0, out: 0 };
/** The business balance when this spec started (other specs' entries and payments are in it). */
let balanceBase = 0;

async function row<T extends Record<string, unknown>>(sql: string, params: unknown[] = []) {
  return (await queryOne<T>(sql, params))!;
}
const cashbook = () =>
  row<{ cash: string; money_in: string; money_out: string }>(
    `SELECT COALESCE(sum(CASE WHEN direction = 'IN' THEN amount ELSE -amount END), 0)::text AS cash,
            COALESCE(sum(amount) FILTER (WHERE direction = 'IN' AND entry_type <> 'REVERSAL' AND NOT EXISTS (SELECT 1 FROM cashbook_entries r WHERE r.reversal_of_id = e.id)), 0)::text AS money_in,
            COALESCE(sum(amount) FILTER (WHERE direction = 'OUT' AND entry_type <> 'REVERSAL' AND NOT EXISTS (SELECT 1 FROM cashbook_entries r WHERE r.reversal_of_id = e.id)), 0)::text AS money_out
     FROM cashbook_entries e`,
  );
/** Cash, Money In and Money Out since this spec started (whole rupees are exact in a JS number here). */
const scenario = async () => {
  const c = await cashbook();
  return { cash: Number(c.cash) - base.cash, moneyIn: Number(c.money_in) - base.in, moneyOut: Number(c.money_out) - base.out };
};
/**
 * The Purchases page's "Business balance" card shows the business balance from
 * the records: opening + the owner's entries − posted supplier payments −
 * posted expenses; returns the balance shown.
 */
async function expectBalanceCard(page: Page) {
  const sql = await row<{ current: string; suppliers: string; expenses: string }>(
    `SELECT ((SELECT COALESCE(sum(CASE WHEN direction = 'ADD' THEN amount ELSE -amount END), 0) FROM business_balance_entries)
            - (SELECT COALESCE(sum(amount), 0) FROM supplier_payments WHERE status = 'POSTED')
            - (SELECT COALESCE(sum(amount), 0) FROM expenses WHERE status = 'POSTED'))::numeric(14,2)::text AS current,
            (SELECT COALESCE(sum(amount), 0) FROM supplier_payments WHERE status = 'POSTED')::numeric(14,2)::text AS suppliers,
            (SELECT COALESCE(sum(amount), 0) FROM expenses WHERE status = 'POSTED')::numeric(14,2)::text AS expenses`,
  );
  await page.goto("/purchases");
  const card = v(page.getByTestId("business-balance-card"));
  await expect(card.getByTestId("bb-card-current")).toHaveText(rs(sql.current));
  const out = (value: string) => (Number(value) === 0 ? rs(0) : `−${rs(value)}`);
  await expect(card.getByTestId("bb-card-suppliers")).toHaveText(out(sql.suppliers));
  await expect(card.getByTestId("bb-card-expenses")).toHaveText(out(sql.expenses));
  return Number(sql.current);
}

const supplier = () =>
  row<{ owed: string; stock_value: string; payments: number }>(
    `SELECT (SELECT COALESCE(sum(total_amount - paid_amount - adjusted_amount), 0) FROM purchases WHERE supplier_id = $1 AND status IN ('ORDERED', 'PARTIALLY_RECEIVED', 'RECEIVED'))::numeric(14,2)::text AS owed,
            (SELECT COALESCE(sum(round(remaining_quantity * unit_cost, 2)), 0) FROM stock_batches WHERE supplier_id = $1 AND status = 'ACTIVE')::numeric(14,2)::text AS stock_value,
            (SELECT count(*)::int FROM supplier_payments WHERE supplier_id = $1 AND status = 'POSTED') AS payments`,
    [ids.supplier],
  );
const purchaseRow = (id: string) =>
  row<{ payment: string; paid: string; adjusted: string; grns: number }>(
    `SELECT p.payment_status::text AS payment, p.paid_amount::text AS paid, p.adjusted_amount::text AS adjusted,
            (SELECT count(*)::int FROM goods_received_notes g WHERE g.purchase_id = p.id AND g.status = 'CONFIRMED') AS grns
     FROM purchases p WHERE p.id = $1`,
    [id],
  );

/** A purchase through the normal form with the chosen payment option, then received in full with the normal GRN. */
async function buyAndReceive(page: Page, product: string, quantity: string, cost: string, option: RegExp, partialAmount?: string) {
  await page.goto("/purchases/new");
  await v(page.getByRole("combobox", { name: "Supplier", exact: true })).selectOption({ label: "Scenario Traders" });
  await v(page.getByRole("combobox", { name: "Search products to add" })).fill(product);
  await v(page.getByRole("option", { name: new RegExp(`^${product}`) })).click();
  const line = v(page.getByTestId("purchase-line")).filter({ hasText: new RegExp(`\\d+\\. ${product}`) });
  await line.getByLabel(/^Quantity/).fill(quantity);
  await line.getByLabel("Buying price / unit").fill(cost);
  await v(page.getByRole("radio", { name: option })).check();
  if (partialAmount) await v(page.getByLabel("Amount paid now")).fill(partialAmount);
  await page.getByRole("button", { name: "Place order" }).click();
  await expect(toast(page, "Order placed.")).toBeVisible();
  const id = page.url().match(/purchases\/([0-9a-f-]{36})/)![1];

  await page.goto(`/grn/new?purchase=${id}`);
  await v(page.getByTestId("grn-line")).filter({ hasText: new RegExp(`\\d+\\. ${product}`) }).getByLabel("Received now").fill(quantity);
  await page.getByRole("button", { name: "Confirm GRN" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Confirm GRN" }).click();
  await expect(toast(page, "GRN confirmed.")).toBeVisible();
  return id;
}

test.describe.configure({ mode: "serial", timeout: 180_000 });

test.beforeAll(async () => {
  await withTestDb(async (client) => {
    const one = async (sql: string, params: unknown[] = []) => (await client.query<{ id: string }>(sql, params)).rows[0].id;
    const kg = await one("SELECT id FROM units WHERE symbol = 'kg'");
    ids.supplier = await one("INSERT INTO suppliers (id, name, updated_at) VALUES (gen_random_uuid(), 'Scenario Traders', now()) RETURNING id");
    ids.rice = await one("INSERT INTO products (id, product_name_en, sku, unit_id, updated_at) VALUES (gen_random_uuid(), 'Scenario Rice', 'SCN-RICE', $1, now()) RETURNING id", [kg]);
    ids.sugar = await one("INSERT INTO products (id, product_name_en, sku, unit_id, updated_at) VALUES (gen_random_uuid(), 'Scenario Sugar', 'SCN-SUGAR', $1, now()) RETURNING id", [kg]);
    await one("INSERT INTO shops (id, name, city, updated_at) VALUES (gen_random_uuid(), 'Scenario Shop', 'Kurunegala', now()) RETURNING id");
    await one("INSERT INTO expense_categories (id, name, updated_at) VALUES (gen_random_uuid(), 'Scenario Transport', now()) RETURNING id");
  });
});

test.describe("purchase payment options: the owner's test cases A-F", () => {
  test("starting cash Rs. 500,000; A: already paid Rs. 180,000 - stock in, fully paid, nothing owed, cash unchanged", async ({ page }) => {
    await login(page);
    const start = await cashbook();
    base = { cash: Number(start.cash), in: Number(start.money_in), out: Number(start.money_out) };
    await withTestDb((c) =>
      c.query(
        "INSERT INTO cashbook_entries (id, entry_date, direction, entry_type, amount, method, description, created_by_id) VALUES (gen_random_uuid(), CURRENT_DATE, 'IN', 'OPENING_BALANCE', 500000, 'CASH', 'Starting cash (scenario A-F)', (SELECT id FROM users LIMIT 1))",
      ),
    );
    balanceBase = await expectBalanceCard(page);
    // The opening balance is cash in hand, not Money In from trading: measure from here.
    const opened = await cashbook();
    base = { cash: Number(opened.cash) - 500000, in: Number(opened.money_in), out: Number(opened.money_out) };
    expect(await scenario()).toEqual({ cash: 500000, moneyIn: 0, moneyOut: 0 });
    expect((await expectBalanceCard(page)) - balanceBase).toBe(0); // opening cash isn't the business balance

    ids.a = await buyAndReceive(page, "Scenario Rice", "900", "200", /^Already paid \(Paid before ERP\)/);
    expect(await purchaseRow(ids.a)).toEqual({ payment: "PAID", paid: "0.00", adjusted: "180000.00", grns: 1 });
    expect(await supplier()).toEqual({ owed: "0.00", stock_value: "180000.00", payments: 0 });
    expect(await scenario()).toEqual({ cash: 500000, moneyIn: 0, moneyOut: 0 });
    expect((await expectBalanceCard(page)) - balanceBase).toBe(0); // already paid before the ERP: no money paid now
  });

  test("B: pay now Rs. 100,000 - Money Out +100,000, cash Rs. 400,000", async ({ page }) => {
    await login(page);
    ids.b = await buyAndReceive(page, "Scenario Sugar", "500", "200", /^Pay now/);
    expect(await purchaseRow(ids.b)).toEqual({ payment: "PAID", paid: "100000.00", adjusted: "0.00", grns: 1 });
    expect(await supplier()).toEqual({ owed: "0.00", stock_value: "280000.00", payments: 1 });
    expect(await scenario()).toEqual({ cash: 400000, moneyIn: 0, moneyOut: 100000 });
    expect((await expectBalanceCard(page)) - balanceBase).toBe(-100000); // paid to the supplier now
  });

  test("C: partially paid Rs. 40,000 of Rs. 100,000 - Money Out +40,000, cash Rs. 360,000, owed Rs. 60,000", async ({ page }) => {
    await login(page);
    ids.c = await buyAndReceive(page, "Scenario Rice", "500", "200", /^Partially paid/, "40000");
    expect(await purchaseRow(ids.c)).toEqual({ payment: "PARTIALLY_PAID", paid: "40000.00", adjusted: "0.00", grns: 1 });
    expect(await supplier()).toEqual({ owed: "60000.00", stock_value: "380000.00", payments: 2 });
    expect(await scenario()).toEqual({ cash: 360000, moneyIn: 0, moneyOut: 140000 });
    expect((await expectBalanceCard(page)) - balanceBase).toBe(-140000); // 40,000 more paid now
  });

  test("D: credit Rs. 50,000 - no Money Out, cash Rs. 360,000, owed +50,000", async ({ page }) => {
    await login(page);
    ids.d = await buyAndReceive(page, "Scenario Sugar", "250", "200", /^Credit \/ Unpaid/);
    expect(await purchaseRow(ids.d)).toEqual({ payment: "UNPAID", paid: "0.00", adjusted: "0.00", grns: 1 });
    expect(await supplier()).toEqual({ owed: "110000.00", stock_value: "430000.00", payments: 2 });
    expect(await scenario()).toEqual({ cash: 360000, moneyIn: 0, moneyOut: 140000 });
    expect((await expectBalanceCard(page)) - balanceBase).toBe(-140000); // credit: nothing paid
  });

  test("E: a cash sale of Rs. 150,000 from the already paid stock - Money In +150,000, cash Rs. 510,000, COGS and profit from its batch cost", async ({ page }) => {
    await login(page);
    const batch = await row<{ number: string }>("SELECT b.batch_number AS number FROM stock_batches b JOIN purchase_lines pl ON pl.id = b.purchase_line_id WHERE pl.purchase_id = $1", [ids.a]);
    await page.goto("/orders/new");
    await v(page.getByRole("combobox", { name: "Search shops" })).fill("Scenario Shop");
    await v(page.getByRole("option", { name: /Scenario Shop/ })).first().click();
    await v(page.getByRole("combobox", { name: "Search products" })).fill("Scenario Rice");
    await v(page.getByRole("option", { name: /Scenario Rice/ })).first().click();
    const allocation = v(page.getByTestId("delivery-batch")).filter({ hasText: batch.number });
    await allocation.getByRole("checkbox", { name: new RegExp(`Take from batch ${batch.number}\\b`) }).check();
    await allocation.getByLabel(/^Quantity/).fill("500");
    await allocation.getByLabel("Your price / unit").fill("300");
    await allocation.getByLabel("Shop retail price / unit").fill("340");
    await v(page.getByRole("button", { name: "Review order" })).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Save order" }).click();
    await expect(page).toHaveURL(/\/deliveries\/[0-9a-f-]{36}(\?|$)/, { timeout: 30_000 });
    ids.sale = page.url().match(/deliveries\/([0-9a-f-]{36})/)![1];
    // T134: collected, then delivered with the cash received.
    await completeDelivery(page, ids.sale, { amount: "150000" });

    // 500 kg from the already paid batch (cost 200): COGS 100,000, gross profit 50,000; paid in full.
    const sale = await row<Record<string, string>>(
      "SELECT total_amount::text AS total, cogs_amount::text AS cogs, (total_amount - cogs_amount)::text AS profit, paid_amount::text AS paid, payment_status::text AS payment FROM deliveries WHERE id = $1",
      [ids.sale],
    );
    expect(sale).toEqual({ total: "150000.00", cogs: "100000.00", profit: "50000.00", paid: "150000.00", payment: "PAID" });
    await expect(v(page.getByTestId("detail-cogs"))).toHaveText(rs(100000));
    await expect(v(page.getByTestId("detail-profit"))).toContainText(rs(50000));
    expect(await remaining(batch.number)).toBe("400.000"); // 900 - 500
    expect(await supplier()).toEqual({ owed: "110000.00", stock_value: "330000.00", payments: 2 });
    expect(await scenario()).toEqual({ cash: 510000, moneyIn: 150000, moneyOut: 140000 });
    expect((await expectBalanceCard(page)) - balanceBase).toBe(-140000); // a sale never moves it
  });

  test("F: another already paid Rs. 50,000 - stock in, cash Rs. 510,000, Money In / Out and the supplier's balance unchanged; every rule holds", async ({ page }) => {
    await login(page);
    ids.f = await buyAndReceive(page, "Scenario Rice", "250", "200", /^Already paid \(Paid before ERP\)/);
    expect(await purchaseRow(ids.f)).toEqual({ payment: "PAID", paid: "0.00", adjusted: "50000.00", grns: 1 });
    expect(await supplier()).toEqual({ owed: "110000.00", stock_value: "380000.00", payments: 2 });
    expect(await scenario()).toEqual({ cash: 510000, moneyIn: 150000, moneyOut: 140000 });
    expect((await expectBalanceCard(page)) - balanceBase).toBe(-140000); // already paid: no money paid now

    // Purchase history tells the payment types apart.
    await page.goto(`/purchases?supplier=${ids.supplier}&payment=already-paid`);
    await expect(v(page.getByRole("row")).filter({ hasText: "Already paid (before ERP)" })).toHaveCount(2); // A and F
    await page.goto(`/purchases?supplier=${ids.supplier}&payment=credit`);
    await expect(v(page.getByRole("row")).filter({ hasText: "Unpaid" })).toHaveCount(1); // D
    await page.goto(`/purchases?supplier=${ids.supplier}&payment=partial`);
    await expect(v(page.getByRole("row")).filter({ hasText: "Partially paid" })).toHaveCount(1); // C
    await page.goto(`/purchases?supplier=${ids.supplier}&payment=paid`);
    await expect(v(page.getByRole("row")).filter({ hasText: /Paid/ })).toHaveCount(1); // B (paid now)

    // Every integrity rule holds for this scenario's records.
    const numbers = new Set(
      (
        await withTestDb(
          async (c) =>
            (
              await c.query<{ n: string }>(
                "SELECT purchase_number AS n FROM purchases WHERE supplier_id = $1 UNION ALL SELECT invoice_number FROM deliveries WHERE id = $2",
                [ids.supplier, ids.sale],
              )
            ).rows,
        )
      ).map((r) => r.n),
    );
    const results = await withTestDb((client) => runIntegrityChecks((sql) => client.query(sql)));
    expect(results).toHaveLength(INTEGRITY_CHECKS.length);
    const broken = results.flatMap(({ check, violations }) => violations.filter((r) => Object.values(r).some((value) => numbers.has(String(value)))).map((r) => ({ id: check.id, r })));
    expect(broken).toEqual([]);
  });

  test("G: a purchase paid with a real payment, switched to already paid (payment voided, marked): Money in / out count neither the voided payment nor its reversal", async ({ page }) => {
    await login(page);
    ids.g = await buyAndReceive(page, "Scenario Sugar", "10", "200", /^Pay now/);
    expect(await scenario()).toEqual({ cash: 508000, moneyIn: 150000, moneyOut: 142000 });
    expect((await expectBalanceCard(page)) - balanceBase).toBe(-142000); // 2,000 paid now

    // Void its payment (the owner's first step) ...
    const payment = await row<{ id: string }>("SELECT supplier_payment_id::text AS id FROM supplier_payment_allocations WHERE purchase_id = $1", [ids.g]);
    await page.goto(`/payments/supplier-payments/${payment.id}`);
    await v(page.getByRole("button", { name: "Void payment" })).click();
    await page.getByRole("dialog").getByLabel("Reason").fill("Paid before using the ERP, not from current cash");
    await page.getByRole("dialog").getByRole("button", { name: "Void payment" }).click();
    await expect(toast(page, /voided/)).toBeVisible();
    // ... then mark the purchase as already paid.
    await page.goto(`/purchases/${ids.g}`);
    await v(page.getByRole("button", { name: "Mark as already paid" })).click();
    await page.getByRole("dialog").getByRole("button", { name: "Mark as already paid" }).click();
    await expect(toast(page, /Marked as already paid/)).toBeVisible();
    expect(await purchaseRow(ids.g)).toMatchObject({ payment: "PAID", paid: "0.00", adjusted: "2000.00" });

    // The voided payment and its reversal are neither Money out nor Money in: back to F's figures.
    expect(await scenario()).toEqual({ cash: 510000, moneyIn: 150000, moneyOut: 140000 });
    expect((await expectBalanceCard(page)) - balanceBase).toBe(-140000); // the voided payment no longer counts
    // The Payments overview (cash flow) and the cashbook show the same active figures.
    const today = calendarDateIn("Asia/Colombo");
    const active = "entry_type <> 'REVERSAL' AND NOT EXISTS (SELECT 1 FROM cashbook_entries r WHERE r.reversal_of_id = e.id)";
    const day = await row<{ money_in: string; money_out: string }>(
      `SELECT COALESCE(sum(amount) FILTER (WHERE direction = 'IN' AND ${active}), 0)::text AS money_in,
              COALESCE(sum(amount) FILTER (WHERE direction = 'OUT' AND ${active}), 0)::text AS money_out
       FROM cashbook_entries e WHERE entry_date = $1`,
      [today],
    );
    await page.goto(`/payments?from=${today}&to=${today}`);
    await expect(v(page.getByTestId("fin-cash-in"))).toHaveText(rs(day.money_in));
    await expect(v(page.getByTestId("fin-cash-out"))).toHaveText(rs(day.money_out));
    await page.goto(`/reports/view?report=cashbook&period=custom&from=${today}&to=${today}`);
    await expect(v(page.getByTestId("report-total-in")).first()).toHaveText(rs(day.money_in));
    await expect(v(page.getByTestId("report-total-out")).first()).toHaveText(rs(day.money_out));
  });

  test("H: an expense lowers the business balance on the Purchases page; voiding it restores it (and Money out)", async ({ page }) => {
    await login(page);
    const before = await expectBalanceCard(page);
    await page.goto("/expenses/new");
    await v(page.getByLabel("Category")).selectOption({ label: "Scenario Transport" });
    await v(page.getByLabel("Amount")).fill("10000");
    await v(page.getByLabel("Description")).fill("Lorry hire (scenario H)");
    await v(page.getByRole("button", { name: "Save expense" })).click();
    await expect(toast(page, "Expense recorded")).toBeVisible();
    const expense = page.url().match(/expenses\/([0-9a-f-]{36})/)![1];
    expect((await expectBalanceCard(page)) - before).toBe(-10000);
    expect(await scenario()).toEqual({ cash: 500000, moneyIn: 150000, moneyOut: 150000 });

    await page.goto(`/expenses/${expense}`);
    await v(page.getByRole("button", { name: "Void expense" })).click();
    await page.getByRole("dialog").getByLabel("Reason").fill("Hired by mistake");
    await page.getByRole("dialog").getByRole("button", { name: "Void expense" }).click();
    await expect(toast(page, /voided and reversed in the cashbook/)).toBeVisible();
    expect(await expectBalanceCard(page)).toBe(before);
    expect(await scenario()).toEqual({ cash: 510000, moneyIn: 150000, moneyOut: 140000 });

    // The cashbook (now a report) still balances: its closing balance is every entry, in minus out.
    const cash = await cashbook();
    await page.goto(`/reports/view?report=cashbook&period=custom&from=2020-01-01&to=${calendarDateIn("Asia/Colombo")}`);
    await expect(v(page.getByTestId("report-summary-line")).filter({ hasText: "Balance at end" }).first()).toContainText(rs(cash.cash));
  });
});

const remaining = async (batch: string) => (await row<{ r: string }>("SELECT remaining_quantity::text AS r FROM stock_batches WHERE batch_number = $1", [batch])).r;
