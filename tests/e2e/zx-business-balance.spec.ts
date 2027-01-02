import type { Page } from "@playwright/test";
import { formatMoney } from "../../lib/format";
import { INTEGRITY_CHECKS, runIntegrityChecks } from "../../lib/integrity/checks";
import { queryOne, withTestDb } from "./fixtures/db";
import { OWNER, completeDelivery, expect, login, test } from "./helpers";

/**
 * Business balance (T129, owner's decisions 28 Dec 2026), end to end: the
 * opening balance set once, Add / Deduct entries with the source Cash or
 * Sales revenue, money paid out (expenses, supplier payments) lowering it,
 * sales and shop payments never moving it, nothing written twice, reversals,
 * the history with its running balance, and the dashboard cards.
 *
 * The file name makes it run after the other specs (other than the final
 * opening-balance and integrity audits): their supplier payments, expenses and
 * invoices are already there, so every expected figure is computed from the
 * database, never assumed.
 */

const v = <T extends { filter(o: { visible: boolean }): T }>(locator: T) => locator.filter({ visible: true });
const rs = (value: string | number) => formatMoney(String(value));
const cents = (value: string | number) => Math.round(Number(value) * 100);
const money = (c: number) => (c / 100).toFixed(2);
const PAGE = "/payments/business-balance";
const ids: Record<string, string> = {};

async function row<T extends Record<string, unknown>>(sql: string, params: unknown[] = []) {
  return (await queryOne<T>(sql, params))!;
}

/** The figures the page must show, from the source records. */
async function expected() {
  const r = await row<{ entries: string; opening: string; cash: string; sales: string; paid_out: string; total_sales: string; received: string; opening_cash: string; counts: string }>(
    `SELECT
       (SELECT COALESCE(sum(CASE WHEN direction = 'ADD' THEN amount ELSE -amount END), 0) FROM business_balance_entries)::numeric(14,2)::text AS entries,
       (SELECT COALESCE(sum(CASE WHEN direction = 'ADD' THEN amount ELSE -amount END), 0) FROM business_balance_entries WHERE source = 'OPENING')::numeric(14,2)::text AS opening,
       (SELECT COALESCE(sum(CASE WHEN direction = 'ADD' THEN amount ELSE -amount END), 0) FROM business_balance_entries WHERE source = 'CASH')::numeric(14,2)::text AS cash,
       (SELECT COALESCE(sum(CASE WHEN direction = 'ADD' THEN amount ELSE -amount END), 0) FROM business_balance_entries WHERE source = 'SALES_REVENUE')::numeric(14,2)::text AS sales,
       ((SELECT COALESCE(sum(amount), 0) FROM supplier_payments WHERE status = 'POSTED') + (SELECT COALESCE(sum(amount), 0) FROM expenses WHERE status = 'POSTED'))::numeric(14,2)::text AS paid_out,
       (SELECT COALESCE(sum(total_amount), 0) FROM deliveries WHERE status = 'POSTED' AND fulfilment_status = 'DELIVERED')::numeric(14,2)::text AS total_sales,
       (SELECT COALESCE(sum(amount), 0) FROM customer_payments WHERE status = 'POSTED')::numeric(14,2)::text AS received,
       (SELECT COALESCE(sum(e.amount), 0) FROM cashbook_entries e WHERE e.entry_type = 'OPENING_BALANCE' AND e.direction = 'IN'
          AND NOT EXISTS (SELECT 1 FROM cashbook_entries r WHERE r.reversal_of_id = e.id))::numeric(14,2)::text AS opening_cash,
       (SELECT count(*) FROM cashbook_entries)::text || '/' || (SELECT count(*) FROM deliveries)::text || '/' || (SELECT count(*) FROM customer_payments)::text AS counts`,
  );
  return {
    current: money(cents(r.entries) - cents(r.paid_out)),
    opening: r.opening,
    cash: r.cash,
    sales: r.sales,
    totalSales: r.total_sales,
    notMoved: money(cents(r.total_sales) - cents(r.sales)),
    received: r.received,
    openingCash: r.opening_cash,
    /** cashbook entries / invoices / shop payments: what an entry must never add to. */
    counts: r.counts,
  };
}

const figure = (page: Page, id: string) => v(page.getByTestId(id));

/** The page shows exactly the figures computed from the database. */
async function expectPage(page: Page) {
  const e = await expected();
  await page.goto(PAGE);
  await expect(figure(page, "balance-current")).toHaveText(rs(e.current));
  await expect(figure(page, "balance-opening")).toHaveText(rs(e.opening));
  await expect(figure(page, "balance-sales-moved")).toHaveText(rs(e.sales));
  await expect(figure(page, "balance-cash-moved")).toHaveText(rs(e.cash));
  await expect(figure(page, "balance-total-sales")).toHaveText(rs(e.totalSales));
  await expect(figure(page, "balance-sales-not-moved")).toHaveText(rs(e.notMoved));
  return e;
}

async function addEntry(page: Page, entry: { direction: "Add" | "Deduct"; source: "Cash" | "Sales revenue"; amount: string; description: string; reference?: string }) {
  await page.goto(PAGE);
  const form = v(page.getByTestId("balance-entry-form"));
  await form.getByTestId("balance-direction").getByRole("radio", { name: new RegExp(`^${entry.direction}`) }).check();
  await form.getByTestId("balance-source").getByRole("radio", { name: new RegExp(`^${entry.source}`) }).check();
  await form.getByRole("textbox", { name: "Amount", exact: true }).fill(entry.amount);
  await form.getByRole("textbox", { name: "Description", exact: true }).fill(entry.description);
  if (entry.reference) await form.getByLabel(/^Reference number/).fill(entry.reference);
  await form.getByRole("button", { name: entry.direction === "Add" ? "Add to balance" : "Deduct from balance" }).click();
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Business balance entry recorded" })).toBeVisible();
}

test.describe.configure({ mode: "serial", timeout: 180_000 });

test.beforeAll(async () => {
  // Stock to sell through the real delivery form: PUR-BAL-0001, B-BAL-001 (20 pcs @ 50), as a GRN writes it.
  await withTestDb(async (client) => {
    const one = async (sql: string, params: unknown[] = []) => (await client.query<{ id: string }>(sql, params)).rows[0].id;
    const owner = await one("SELECT id FROM users LIMIT 1");
    const pcs = await one("SELECT id FROM units WHERE symbol = 'pcs'");
    const supplier = await one("INSERT INTO suppliers (id, name, updated_at) VALUES (gen_random_uuid(), 'Balance Spec Supplier', now()) RETURNING id");
    const product = await one("INSERT INTO products (id, product_name_en, sku, unit_id, updated_at) VALUES (gen_random_uuid(), 'Balance Spec Soap', 'BAL-SOAP', $1, now()) RETURNING id", [pcs]);
    ids.shop = await one("INSERT INTO shops (id, name, city, updated_at) VALUES (gen_random_uuid(), 'Balance Spec Shop', 'Kurunegala', now()) RETURNING id");
    await one("INSERT INTO expense_categories (id, name, updated_at) VALUES (gen_random_uuid(), 'Balance Spec Transport', now()) RETURNING id");
    const purchase = await one(
      "INSERT INTO purchases (id, purchase_number, supplier_id, purchase_date, total_amount, status, payment_status, created_by_id, updated_at) VALUES (gen_random_uuid(), 'PUR-BAL-0001', $1, CURRENT_DATE - 2, 1000, 'RECEIVED', 'UNPAID', $2, now()) RETURNING id",
      [supplier, owner],
    );
    const grn = await one(
      "INSERT INTO goods_received_notes (id, grn_number, purchase_id, supplier_id, received_at, received_by_id, status, confirmed_at, updated_at) VALUES (gen_random_uuid(), 'GRN-BAL-0001', $1, $2, now() - interval '1 day', $3, 'CONFIRMED', now() - interval '1 day', now()) RETURNING id",
      [purchase, supplier, owner],
    );
    const line = await one(
      "INSERT INTO purchase_lines (id, purchase_id, line_no, product_id, quantity, received_quantity, unit_cost, recommended_unit_price, line_total, product_name_en_snapshot, unit_name_snapshot) VALUES (gen_random_uuid(), $1, 1, $2, 20, 20, 50, 0, 1000, 'Balance Spec Soap', 'Piece') RETURNING id",
      [purchase, product],
    );
    const batch = await one(
      "INSERT INTO stock_batches (id, batch_number, purchase_line_id, product_id, supplier_id, unit_cost, recommended_unit_price, initial_quantity, remaining_quantity, status, first_received_at, updated_at) VALUES (gen_random_uuid(), 'B-BAL-001', $1, $2, $3, 50, 0, 20, 20, 'ACTIVE', now() - interval '1 day', now()) RETURNING id",
      [line, product, supplier],
    );
    const grnLine = await one(
      "INSERT INTO grn_lines (id, grn_id, line_no, purchase_line_id, batch_id, product_id, product_name_en_snapshot, unit_name_snapshot, quantity_expected, quantity_received, quantity_accepted, unit_cost, accepted_value) VALUES (gen_random_uuid(), $1, 1, $2, $3, $4, 'Balance Spec Soap', 'Piece', 20, 20, 20, 50, 1000) RETURNING id",
      [grn, line, batch, product],
    );
    await client.query(
      "INSERT INTO stock_movements (id, batch_id, product_id, movement_type, quantity_change, balance_after, movement_date, grn_line_id, reason, created_by_id) VALUES (gen_random_uuid(), $1, $2, 'GRN_RECEIPT', 20, 20, ((now() - interval '1 day') AT TIME ZONE 'Asia/Colombo')::date, $3, 'fixture receipt', $4)",
      [batch, product, grnLine, owner],
    );
  });
});

test.describe("business balance (T129)", () => {
  test("the opening business balance is set once, suggested from the cashbook's opening cash, never from sales", async ({ page }) => {
    await login(page);
    const before = await expected();
    await page.goto(PAGE);
    await expect(figure(page, "balance-opening")).toHaveText(rs(0));
    await expect(v(page.getByTestId("balance-summary"))).toContainText("Not set yet");
    const opening = v(page.getByTestId("balance-opening-form"));
    if (cents(before.openingCash) > 0) await expect(opening.getByLabel("Opening balance")).toHaveValue(before.openingCash); // the cashbook's opening, no sales added
    await opening.getByLabel("Opening balance").fill("100,000.00");
    await opening.getByRole("button", { name: "Set opening balance" }).click();
    await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Opening business balance set" })).toBeVisible();
    const e = await expectPage(page);
    expect(e.opening).toBe("100000.00");
    expect(e.counts).toBe(before.counts); // no cash, sale or payment written
    await expect(v(page.getByTestId("balance-opening-form"))).toHaveCount(0); // set once
    await expect(v(page.getByTestId("balance-summary"))).toContainText("BAL-");
  });

  test("a delivery paid on the spot: sales revenue and cash go up, the business balance does not", async ({ page }) => {
    await login(page);
    const before = await expectPage(page);
    const cashBefore = await row<{ c: string }>("SELECT COALESCE(sum(CASE WHEN direction = 'IN' THEN amount ELSE -amount END), 0)::numeric(14,2)::text AS c FROM cashbook_entries");

    await page.goto("/orders/new");
    await v(page.getByRole("combobox", { name: "Search shops" })).fill("Balance Spec Shop");
    await v(page.getByRole("option", { name: /Balance Spec Shop/ })).first().click();
    await v(page.getByRole("combobox", { name: "Search products" })).fill("Balance Spec Soap");
    await v(page.getByRole("option", { name: /Balance Spec Soap/ })).first().click();
    const batch = v(page.getByTestId("delivery-batch")).filter({ hasText: "B-BAL-001" });
    await batch.getByRole("checkbox", { name: /Take from batch B-BAL-001\b/ }).check();
    await batch.getByLabel(/^Quantity/).fill("4");
    await batch.getByLabel("Your price / unit").fill("80");
    await batch.getByLabel("Shop retail price / unit").fill("95");
    await v(page.getByRole("button", { name: "Review order" })).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Save order" }).click();
    await expect(page).toHaveURL(/\/deliveries\/[0-9a-f-]{36}(\?|$)/, { timeout: 30_000 });
    // T134: collected, then delivered with the money received.
    await completeDelivery(page, page.url().match(/deliveries\/([0-9a-f-]{36})/)![1], { amount: "320" });

    const after = await expectPage(page);
    expect(after.current).toBe(before.current); // no automatic change
    expect(after.opening).toBe(before.opening);
    expect(cents(after.totalSales) - cents(before.totalSales)).toBe(32000); // revenue recorded
    expect(cents(after.notMoved) - cents(before.notMoved)).toBe(32000);
    expect(cents(after.received) - cents(before.received)).toBe(32000); // money received
    const cashAfter = await row<{ c: string }>("SELECT COALESCE(sum(CASE WHEN direction = 'IN' THEN amount ELSE -amount END), 0)::numeric(14,2)::text AS c FROM cashbook_entries");
    expect(cents(cashAfter.c) - cents(cashBefore.c)).toBe(32000); // the cashbook has it, once
  });

  test("Add / Deduct with Cash or Sales revenue: only the amount typed moves; no cash, sale or payment is written", async ({ page }) => {
    await login(page);
    const start = await expected();
    await addEntry(page, { direction: "Add", source: "Sales revenue", amount: "30000", description: "Sales revenue moved in (test)", reference: "SR-01" });
    let e = await expectPage(page);
    expect(cents(e.current) - cents(start.current)).toBe(3_000_000);
    expect(e.sales).toBe("30000.00");
    expect(e.totalSales).toBe(start.totalSales); // sales revenue itself is unchanged
    expect(cents(start.notMoved) - cents(e.notMoved)).toBe(3_000_000);
    await expect(v(page.getByTestId("balance-entry-form")).getByTestId("balance-direction")).toBeVisible();

    await addEntry(page, { direction: "Add", source: "Cash", amount: "10000", description: "Cash moved in (test)" });
    e = await expectPage(page);
    expect(cents(e.current) - cents(start.current)).toBe(4_000_000);
    expect(e.cash).toBe("10000.00");

    await addEntry(page, { direction: "Deduct", source: "Cash", amount: "2500", description: "Cash taken out (test)" });
    await addEntry(page, { direction: "Deduct", source: "Sales revenue", amount: "5000", description: "Sales revenue taken back (test)" });
    e = await expectPage(page);
    expect(cents(e.current) - cents(start.current)).toBe(3_250_000);
    expect(e.cash).toBe("7500.00");
    expect(e.sales).toBe("25000.00");
    expect(e.counts).toBe(start.counts); // nothing counted twice anywhere

    // History: newest first, signed changes, running balance, recorded by the owner.
    const rows = v(page.getByTestId("balance-row"));
    await expect(rows.first()).toContainText("Sales revenue taken back (test)");
    await expect(rows.first().getByTestId("balance-row-change")).toHaveText(`−${rs(5000)}`);
    await expect(rows.first().getByTestId("balance-row-balance")).toHaveText(rs(e.current));
    await expect(rows.first()).toContainText(OWNER.name);
    await expect(rows.filter({ hasText: "Sales revenue moved in (test)" })).toContainText("Ref SR-01");
  });

  test("a resubmitted form records nothing twice", async ({ page }) => {
    await login(page);
    await page.goto(PAGE);
    const form = v(page.getByTestId("balance-entry-form"));
    await form.getByTestId("balance-source").getByRole("radio", { name: /^Cash/ }).check();
    await form.getByRole("textbox", { name: "Amount", exact: true }).fill("777");
    await form.getByRole("textbox", { name: "Description", exact: true }).fill("Submitted twice (test)");
    const sent = page.waitForRequest((r) => r.method() === "POST" && Boolean(r.headers()["next-action"]));
    await form.getByRole("button", { name: "Add to balance" }).click();
    const request = await sent;
    await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Business balance entry recorded" })).toBeVisible();
    await page.request.fetch(request); // the very same submission again (same request id)
    const n = await row<{ n: number }>("SELECT count(*)::int AS n FROM business_balance_entries WHERE description = 'Submitted twice (test)'");
    expect(n.n).toBe(1);
  });

  test("an entry is corrected by a reversal, once; the opening can be set again only after reversing it", async ({ page }) => {
    await login(page);
    const before = await expected();
    await page.goto(PAGE);
    const cashRow = v(page.getByTestId("balance-row")).filter({ hasText: "Cash moved in (test)" });
    await cashRow.getByRole("button", { name: "Reverse" }).click();
    await page.getByRole("dialog").getByLabel("Reason").fill("Entered by mistake");
    await page.getByRole("dialog").getByRole("button", { name: "Reverse entry" }).click();
    await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Entry reversed" })).toBeVisible();
    const e = await expectPage(page);
    expect(cents(before.current) - cents(e.current)).toBe(1_000_000);
    await expect(cashRow.getByTestId("balance-row-kind")).toContainText("reversed");
    await expect(cashRow.getByRole("button", { name: "Reverse" })).toHaveCount(0);
    const reversal = v(page.getByTestId("balance-row")).filter({ hasText: "Reversal of" }).first();
    await expect(reversal.getByRole("button", { name: "Reverse" })).toHaveCount(0);

    // The opening: reversed, then set again (only ever one in force).
    await v(page.getByTestId("balance-row")).filter({ hasText: "Opening business balance" }).first().getByRole("button", { name: "Reverse" }).click();
    await page.getByRole("dialog").getByLabel("Reason").fill("Wrong opening amount");
    await page.getByRole("dialog").getByRole("button", { name: "Reverse entry" }).click();
    await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Entry reversed" })).toBeVisible();
    await page.reload();
    const opening = v(page.getByTestId("balance-opening-form"));
    await opening.getByLabel("Opening balance").fill("120000");
    await opening.getByRole("button", { name: "Set opening balance" }).click();
    await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Opening business balance set" })).toBeVisible();
    expect((await expectPage(page)).opening).toBe("120000.00");
  });

  test("money paid out lowers it: an expense deducts; voiding the expense restores it", async ({ page }) => {
    await login(page);
    const before = await expectPage(page);
    await page.goto("/expenses/new");
    await v(page.getByLabel("Category")).selectOption({ label: "Balance Spec Transport" });
    await v(page.getByLabel("Amount")).fill("1250");
    await v(page.getByLabel("Description")).fill("Lorry hire (balance test)");
    await v(page.getByRole("button", { name: "Save expense" })).click();
    await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Expense recorded" })).toBeVisible();
    const expense = page.url().match(/expenses\/([0-9a-f-]{36})/)![1];
    let e = await expectPage(page);
    expect(cents(before.current) - cents(e.current)).toBe(125_000);
    const paidOut = v(page.getByTestId("balance-row")).filter({ hasText: "Lorry hire (balance test)" });
    await expect(paidOut.getByTestId("balance-row-kind")).toContainText("Expense");
    await expect(paidOut.getByTestId("balance-row-change")).toHaveText(`−${rs(1250)}`);

    await page.goto(`/expenses/${expense}`);
    await v(page.getByRole("button", { name: "Void expense" })).click();
    await page.getByRole("dialog").getByLabel("Reason").fill("Hired by mistake");
    await page.getByRole("dialog").getByRole("button", { name: "Void expense" }).click();
    await expect(page.locator("[data-sonner-toast]").filter({ hasText: /voided and reversed in the cashbook/ })).toBeVisible();
    e = await expectPage(page);
    expect(e.current).toBe(before.current);
  });

  test("the dashboard shows the same figures, each on its own card; the ledger rules hold", async ({ page }) => {
    await login(page);
    const e = await expected();
    await page.goto("/dashboard");
    for (const title of ["Business balance", "Cash & sales revenue"]) await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
    const kpi = (id: string) => v(page.getByTestId(`kpi-${id}-value`));
    await expect(kpi("business-balance")).toHaveText(rs(e.current));
    await expect(kpi("business-opening")).toHaveText(rs(e.opening));
    await expect(kpi("sales-moved")).toHaveText(rs(e.sales));
    await expect(kpi("cash-moved")).toHaveText(rs(e.cash));
    await expect(kpi("opening-cash")).toHaveText(rs(e.openingCash));
    await expect(kpi("money-received")).toHaveText(rs(e.received));
    await expect(kpi("total-sales")).toHaveText(rs(e.totalSales));
    await expect(kpi("sales-not-moved")).toHaveText(rs(e.notMoved));
    await expect(page.getByTestId("kpi-business-balance")).toHaveAttribute("href", PAGE);

    // The database refuses edits to the ledger, and the business balance rules hold over all of it.
    const refused = (sql: string) =>
      withTestDb(async (client) => {
        try {
          await client.query(sql);
          return "accepted";
        } catch (error) {
          return error instanceof Error ? error.message : String(error);
        }
      });
    expect(await refused("UPDATE business_balance_entries SET amount = 1")).toMatch(/append-only/);
    expect(await refused("DELETE FROM business_balance_entries")).toMatch(/append-only/);
    const results = await withTestDb((client) => runIntegrityChecks((sql) => client.query(sql)));
    expect(results).toHaveLength(INTEGRITY_CHECKS.length);
    for (const id of ["B1", "B2", "R7"]) expect(results.find((r) => r.check.id === id)!.violations).toEqual([]);
  });
});
