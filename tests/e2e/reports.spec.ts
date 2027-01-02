import type { Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { strFromU8, unzipSync } from "fflate";
import { formatCalendarDate, formatMoney } from "../../lib/format";
import { addDays } from "../../lib/reports/period";
import { calendarDateIn } from "../../lib/time";
import { queryOne, withTestDb } from "./fixtures/db";
import { expect, login, test } from "./helpers";

/**
 * Stage 10 reports & analytics. A self-contained fixture (its own supplier,
 * product, category and shops, dated six weeks back) gives exact expected
 * figures; global figures are compared with SQL over the same period.
 *
 * Fixture (all "Report ..." records), D = today - 45:
 *   Purchase PUR-RPT-0001 (D-1): rice 105 kg @ 200 + 50 kg @ 220 = 32,000.00
 *   GRN-RPT-0001 (D-1): line 1 delivered 105 = 100 accepted + 3 damaged + 2 rejected
 *     -> batch B-RPT-1 holds 100 (never 105); line 2 accepted 50 -> batch B-RPT-2
 *   INV-RPT-0001 (D)   Shop A: 40 kg from B-RPT-1 @ 300 = 12,000 (cost 8,000)
 *   INV-RPT-0002 (D+1) Shop B: 10 kg from B-RPT-2 @ 310 =  3,100 (cost 2,200)
 *   INV-RPT-0003 (D+1) Shop A: 5 kg @ 300 = 1,500, VOIDED (never a sale)
 *   RCT-RPT-0001 (D+2) Shop A pays 5,000 cash; RCT-RPT-0002 1,000 VOIDED (cashbook reversal)
 *   EXP-RPT-0001 (D+3) transport 750 cash
 *   Remaining: B-RPT-1 60 x 200 = 12,000; B-RPT-2 40 x 220 = 8,800
 */

const v = <T extends { filter(o: { visible: boolean }): T }>(locator: T) => locator.filter({ visible: true });
const rs = (value: string | number) => formatMoney(String(value));
const TODAY = calendarDateIn("Asia/Colombo");
const D = addDays(TODAY, -45);
const FROM = addDays(D, -1);
const TO = addDays(D, 5);
const RANGE = `period=custom&from=${FROM}&to=${TO}`;
const ids: Record<string, string> = {};

test.describe.configure({ mode: "serial", timeout: 120_000 });

test.beforeAll(async () => {
  await withTestDb(async (client) => {
    const one = async (sql: string, params: unknown[] = []) => (await client.query<{ id: string }>(sql, params)).rows[0].id;
    const owner = await one("SELECT id FROM users LIMIT 1");
    const kg = await one("SELECT id FROM units WHERE symbol = 'kg'");
    ids.category = await one("INSERT INTO categories (id, name, updated_at) VALUES (gen_random_uuid(), 'Report Grains', now()) RETURNING id");
    ids.supplier = await one("INSERT INTO suppliers (id, name, updated_at) VALUES (gen_random_uuid(), 'Report Supplier', now()) RETURNING id");
    ids.rice = await one(
      "INSERT INTO products (id, product_name_en, product_name_si, sku, unit_id, category_id, minimum_stock, updated_at) VALUES (gen_random_uuid(), 'Report Rice', 'වාර්තා සහල්', 'RPT-RICE', $1, $2, 10, now()) RETURNING id",
      [kg, ids.category],
    );
    ids.shopA = await one("INSERT INTO shops (id, name, city, updated_at) VALUES (gen_random_uuid(), 'Report Shop A', 'Kandy', now()) RETURNING id");
    ids.shopB = await one("INSERT INTO shops (id, name, city, updated_at) VALUES (gen_random_uuid(), 'Report Shop B', 'Matale', now()) RETURNING id");

    const purchase = await one(
      "INSERT INTO purchases (id, purchase_number, supplier_id, purchase_date, total_amount, status, payment_status, created_by_id, updated_at) VALUES (gen_random_uuid(), 'PUR-RPT-0001', $1, $2, 32000, 'RECEIVED', 'UNPAID', $3, now()) RETURNING id",
      [ids.supplier, FROM, owner],
    );
    const pline = (no: number, quantity: number, cost: string, total: string) =>
      one(
        "INSERT INTO purchase_lines (id, purchase_id, line_no, product_id, quantity, received_quantity, unit_cost, recommended_unit_price, line_total, product_name_en_snapshot, unit_name_snapshot) VALUES (gen_random_uuid(), $1, $2, $3, $4, $4, $5, 0, $6, 'Report Rice', 'kg') RETURNING id",
        [purchase, no, ids.rice, quantity, cost, total],
      );
    const line1 = await pline(1, 105, "200.0000", "21000.00");
    const line2 = await pline(2, 50, "220.0000", "11000.00");
    const batch = (number: string, line: string, cost: string, initial: number, remaining: number) =>
      one(
        "INSERT INTO stock_batches (id, batch_number, purchase_line_id, product_id, supplier_id, unit_cost, recommended_unit_price, initial_quantity, remaining_quantity, status, first_received_at, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, 0, $6, $7, 'ACTIVE', $8, now()) RETURNING id",
        [number, line, ids.rice, ids.supplier, cost, initial, remaining, `${FROM}T10:00:00+05:30`],
      );
    ids.b1 = await batch("B-RPT-1", line1, "200.0000", 100, 60);
    ids.b2 = await batch("B-RPT-2", line2, "220.0000", 50, 40);
    const grn = await one(
      "INSERT INTO goods_received_notes (id, grn_number, purchase_id, supplier_id, received_at, received_by_id, status, confirmed_at, updated_at) VALUES (gen_random_uuid(), 'GRN-RPT-0001', $1, $2, $3, $4, 'CONFIRMED', $3, now()) RETURNING id",
      [purchase, ids.supplier, `${FROM}T10:00:00+05:30`, owner],
    );
    const gline = (no: number, line: string, batchId: string, received: number, accepted: number, damaged: number, rejected: number, cost: string, value: string) =>
      client.query(
        "INSERT INTO grn_lines (id, grn_id, line_no, purchase_line_id, batch_id, product_id, product_name_en_snapshot, unit_name_snapshot, quantity_expected, quantity_received, quantity_accepted, quantity_damaged, quantity_rejected, quantity_short, unit_cost, accepted_value, discrepancy_note) VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, 'Report Rice', 'kg', $6, $6, $7, $8, $9, 0, $10, $11, $12)",
        [grn, no, line, batchId, ids.rice, received, accepted, damaged, rejected, cost, value, damaged + rejected > 0 ? "3 torn bags, 2 wet" : null],
      );
    await gline(1, line1, ids.b1, 105, 100, 3, 2, "200.0000", "20000.00");
    await gline(2, line2, ids.b2, 50, 50, 0, 0, "220.0000", "11000.00");

    const delivery = async (number: string, shop: string, shopName: string, day: string, batchId: string, qty: number, price: string, cost: string, total: string, lineCost: string, paid: string, status: string, voided = false) => {
      const id = await one(
        `INSERT INTO deliveries (id, invoice_number, shop_id, delivery_date, shop_name_snapshot, total_amount, shop_potential_profit, cogs_amount, paid_amount, payment_status, status, created_by_id, voided_at, voided_by_id, void_reason, updated_at)
         VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, now()) RETURNING id`,
        [number, shop, day, shopName, total, (qty * (350 - Number(price))).toFixed(2), lineCost, paid, status, voided ? "VOIDED" : "POSTED", owner, voided ? new Date() : null, voided ? owner : null, voided ? "Wrong shop" : null],
      );
      await client.query(
        "INSERT INTO delivery_lines (id, delivery_id, line_no, product_id, batch_id, quantity, product_name_en_snapshot, product_name_si_snapshot, invoice_display_name_snapshot, unit_name_snapshot, unit_cost_snapshot, recommended_unit_price_snapshot, distributor_unit_price, shop_retail_unit_price, line_total, line_cost, shop_potential_profit) VALUES (gen_random_uuid(), $1, 1, $2, $3, $4, 'Report Rice', 'වාර්තා සහල්', 'Report Rice', 'kg', $5, 0, $6, 350, $7, $8, $9)",
        [id, ids.rice, batchId, qty, cost, price, total, lineCost, (qty * (350 - Number(price))).toFixed(2)],
      );
      return id;
    };
    ids.inv1 = await delivery("INV-RPT-0001", ids.shopA, "Report Shop A", D, ids.b1, 40, "300.00", "200.0000", "12000.00", "8000.00", "5000.00", "PARTIALLY_PAID");
    ids.inv2 = await delivery("INV-RPT-0002", ids.shopB, "Report Shop B", addDays(D, 1), ids.b2, 10, "310.00", "220.0000", "3100.00", "2200.00", "0", "UNPAID");
    ids.inv3 = await delivery("INV-RPT-0003", ids.shopA, "Report Shop A", addDays(D, 1), ids.b1, 5, "300.00", "200.0000", "1500.00", "1000.00", "0", "UNPAID", true);

    const pay1 = await one(
      "INSERT INTO customer_payments (id, receipt_number, shop_id, payment_date, amount, method, created_by_id) VALUES (gen_random_uuid(), 'RCT-RPT-0001', $1, $2, 5000, 'CASH', $3) RETURNING id",
      [ids.shopA, addDays(D, 2), owner],
    );
    await client.query("INSERT INTO customer_payment_allocations (id, payment_id, delivery_id, amount) VALUES (gen_random_uuid(), $1, $2, 5000)", [pay1, ids.inv1]);
    await client.query("INSERT INTO cashbook_entries (id, entry_date, direction, entry_type, amount, method, description, customer_payment_id, created_by_id) VALUES (gen_random_uuid(), $1, 'IN', 'CUSTOMER_PAYMENT', 5000, 'CASH', 'RCT-RPT-0001', $2, $3)", [
      addDays(D, 2),
      pay1,
      owner,
    ]);
    const pay2 = await one(
      "INSERT INTO customer_payments (id, receipt_number, shop_id, payment_date, amount, method, status, created_by_id, voided_at, voided_by_id, void_reason) VALUES (gen_random_uuid(), 'RCT-RPT-0002', $1, $2, 1000, 'CASH', 'VOIDED', $3, now(), $3, 'Cheque bounced') RETURNING id",
      [ids.shopA, addDays(D, 2), owner],
    );
    const entry = await one("INSERT INTO cashbook_entries (id, entry_date, direction, entry_type, amount, method, description, customer_payment_id, created_by_id) VALUES (gen_random_uuid(), $1, 'IN', 'CUSTOMER_PAYMENT', 1000, 'CASH', 'RCT-RPT-0002', $2, $3) RETURNING id", [
      addDays(D, 2),
      pay2,
      owner,
    ]);
    await client.query("INSERT INTO cashbook_entries (id, entry_date, direction, entry_type, amount, method, description, reversal_of_id, created_by_id) VALUES (gen_random_uuid(), $1, 'OUT', 'REVERSAL', 1000, 'CASH', 'Void RCT-RPT-0002', $2, $3)", [
      addDays(D, 2),
      entry,
      owner,
    ]);
    const expenseCategory = await one("INSERT INTO expense_categories (id, name, updated_at) VALUES (gen_random_uuid(), 'Report Transport', now()) RETURNING id");
    const expense = await one(
      "INSERT INTO expenses (id, expense_number, category_id, expense_date, amount, method, description, created_by_id) VALUES (gen_random_uuid(), 'EXP-RPT-0001', $1, $2, 750, 'CASH', 'Lorry hire', $3) RETURNING id",
      [expenseCategory, addDays(D, 3), owner],
    );
    await client.query("INSERT INTO cashbook_entries (id, entry_date, direction, entry_type, amount, method, description, expense_id, created_by_id) VALUES (gen_random_uuid(), $1, 'OUT', 'EXPENSE', 750, 'CASH', 'Lorry hire', $2, $3)", [addDays(D, 3), expense, owner]);
  });
});

const view = (page: Page, query: string) => page.goto(`/reports/view?${query}`);
const total = (page: Page, key: string) => v(page.getByTestId(`report-total-${key}`));
const rows = (page: Page) => v(page.getByTestId("report-row"));

async function download(page: Page, testId: "csv-export" | "excel-export") {
  const event = page.waitForEvent("download");
  await v(page.getByTestId(testId)).click();
  const file = await event;
  return { name: file.suggestedFilename(), bytes: readFileSync(await file.path()) };
}

test.describe("reports & analytics", () => {
  test("dashboard KPIs and charts come from the records for the chosen period", async ({ page }) => {
    await login(page);
    await page.goto(`/reports?${RANGE}`);
    const sql = await queryOne<{ sales: string; invoices: string; collections: string; expenses: string }>(
      `SELECT (SELECT COALESCE(sum(total_amount), 0) FROM deliveries WHERE status = 'POSTED' AND fulfilment_status = 'DELIVERED' AND delivery_date BETWEEN $1 AND $2)::text AS sales,
              (SELECT count(*) FROM deliveries WHERE status = 'POSTED' AND fulfilment_status = 'DELIVERED' AND delivery_date BETWEEN $1 AND $2)::text AS invoices,
              (SELECT COALESCE(sum(amount), 0) FROM customer_payments WHERE status = 'POSTED' AND payment_date BETWEEN $1 AND $2)::text AS collections,
              (SELECT COALESCE(sum(amount), 0) FROM expenses WHERE status = 'POSTED' AND expense_date BETWEEN $1 AND $2)::text AS expenses`,
      [FROM, TO],
    );
    await expect(page.getByTestId("kpi-sales-value")).toHaveText(rs(sql!.sales));
    await expect(page.getByTestId("kpi-sales")).toContainText(`${sql!.invoices} valid invoices`);
    await expect(page.getByTestId("kpi-collections-value")).toHaveText(rs(sql!.collections));
    await expect(page.getByTestId("kpi-expenses-value")).toHaveText(rs(sql!.expenses));
    // Charts: real rows, tooltips, a table view.
    const products = page.getByTestId("chart-top-products");
    await expect(products.getByTestId("bar-item").filter({ hasText: "Report Rice" })).toContainText(rs(15100));
    await expect(page.getByTestId("chart-top-shops").getByTestId("bar-item").filter({ hasText: "Report Shop A" })).toContainText(rs(12000)); // the voided 1,500 is not a sale
    const sales = page.getByTestId("chart-sales");
    const day = await queryOne<{ sales: string }>("SELECT COALESCE(sum(total_amount), 0)::text AS sales FROM deliveries WHERE status = 'POSTED' AND fulfilment_status = 'DELIVERED' AND delivery_date = $1", [D]);
    await sales.getByRole("button", { name: `${formatCalendarDate(D)}:` }).hover();
    await expect(sales.getByText(`Sales: ${rs(day!.sales)}`)).toBeVisible(); // the tooltip
    await sales.getByRole("button", { name: "Show as table" }).click();
    await expect(sales.getByRole("table")).toBeVisible();
    await expect(page.getByTestId("stock-status")).toBeVisible();
    if (process.env.E2E_SCREENSHOTS) await page.screenshot({ path: `${process.env.E2E_SCREENSHOTS}/reports-dashboard.png`, fullPage: true });

    // Presets: "Today" has none of the fixture's sales.
    await page.getByRole("button", { name: "Today", exact: true }).click();
    await expect(page).toHaveURL(/period=today/);
    await expect(page.getByRole("button", { name: "Today", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("chart-top-products").getByText("Report Rice")).toHaveCount(0);
  });

  test("sales count valid invoices only; voided invoices are listed separately", async ({ page }) => {
    await login(page);
    await view(page, `report=sales-trend&${RANGE}&product=${ids.rice}`);
    await expect(total(page, "sales")).toHaveText(rs(15100));
    await expect(total(page, "invoices")).toHaveText("2");
    await view(page, `report=sales-lines&${RANGE}&product=${ids.rice}&status=all`);
    await expect(rows(page)).toHaveCount(3); // the voided line is shown ...
    await expect(total(page, "total")).toHaveText(rs(15100)); // ... but not counted
    await view(page, `report=invoices-voided&${RANGE}&shop=${ids.shopA}`);
    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page)).toContainText("INV-RPT-0003");
    await view(page, `report=sales-by-shop&${RANGE}&product=${ids.rice}`);
    await expect(rows(page).filter({ hasText: "Report Shop A" })).toContainText(rs(12000));
    await expect(rows(page).filter({ hasText: "Report Shop B" })).toContainText(rs(3100));
    await view(page, `report=sales-by-category&${RANGE}`);
    await expect(rows(page).filter({ hasText: "Report Grains" })).toContainText(rs(15100));
  });

  test("filters in the bar change the report and the URL", async ({ page }) => {
    await login(page);
    await view(page, `report=sales-lines&${RANGE}&product=${ids.rice}`);
    await expect(rows(page)).toHaveCount(2);
    await v(page.getByLabel("Filter: Shop")).selectOption({ label: "Report Shop B" });
    await expect(page).toHaveURL(new RegExp(`shop=${ids.shopB}`));
    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page)).toContainText("INV-RPT-0002");
    await expect(v(page.getByTestId("report-filter-lines"))).toContainText("Shop: Report Shop B");
    // Only the filters a report declares are shown (stock reports have no period).
    await view(page, "report=stock-low");
    await expect(page.getByTestId("period-picker")).toHaveCount(0);
    await expect(v(page.getByLabel("Filter: Shop"))).toHaveCount(0);
    // Bad values are ignored, not trusted.
    await view(page, `report=sales-lines&shop=not-a-uuid&status=bogus&period=nope&page=-4`);
    await expect(v(page.getByTestId("report-title"))).toHaveText("Sales detail (invoice lines)");
  });

  test("GRN reports count only accepted goods as stock; batches stay separate", async ({ page }) => {
    await login(page);
    await view(page, `report=grn-by-product&${RANGE}&supplier=${ids.supplier}`);
    const rice = rows(page).filter({ hasText: "Report Rice" });
    await expect(rice).toContainText("155"); // delivered
    await expect(rice).toContainText("150"); // accepted
    await expect(rice).toContainText(rs(31000)); // accepted value, never the 105 delivered
    await view(page, `report=grn-damaged&${RANGE}&supplier=${ids.supplier}`);
    await expect(rows(page)).toHaveCount(1);
    await expect(total(page, "damagedValue")).toHaveText(rs(600));
    await expect(total(page, "rejectedValue")).toHaveText(rs(400));
    await view(page, `report=grn-discrepancies&${RANGE}&supplier=${ids.supplier}`);
    await expect(rows(page)).toContainText("3 torn bags, 2 wet");

    await view(page, `report=batch-stock&product=${ids.rice}`);
    await expect(rows(page)).toHaveCount(2); // never merged
    await expect(rows(page).filter({ hasText: "B-RPT-1" })).toContainText(rs(12000));
    await expect(rows(page).filter({ hasText: "B-RPT-2" })).toContainText(rs(8800));
    await expect(total(page, "value")).toHaveText(rs(20800));
    await view(page, `report=stock-valuation&category=${ids.category}`);
    await expect(total(page, "value")).toHaveText(rs(20800));
  });

  test("profit uses each batch's own buying price", async ({ page }) => {
    await login(page);
    await view(page, `report=profit-by-batch&${RANGE}&product=${ids.rice}`);
    await expect(rows(page)).toHaveCount(2);
    await expect(rows(page).filter({ hasText: "B-RPT-1" })).toContainText(rs(4000)); // 12,000 - 40 x 200
    await expect(rows(page).filter({ hasText: "B-RPT-2" })).toContainText(rs(900)); // 3,100 - 10 x 220
    await expect(total(page, "profit")).toHaveText(rs(4900));
    await expect(total(page, "cogs")).toHaveText(rs(10200));
    await view(page, `report=profit-by-shop&${RANGE}&product=${ids.rice}`);
    await expect(rows(page).filter({ hasText: "Report Shop A" })).toContainText(rs(4000));

    // Net = gross - discounts - bad debts - expenses (over everything in the period).
    await view(page, `report=profit-loss&${RANGE}`);
    const sql = await queryOne<{ gross: string; expenses: string }>(
      `SELECT (SELECT COALESCE(sum(total_amount - cogs_amount), 0) FROM deliveries WHERE status = 'POSTED' AND fulfilment_status = 'DELIVERED' AND delivery_date BETWEEN $1 AND $2)::text AS gross,
              (SELECT COALESCE(sum(amount), 0) FROM expenses WHERE status = 'POSTED' AND expense_date BETWEEN $1 AND $2)::text AS expenses`,
      [FROM, TO],
    );
    const lines = v(page.getByTestId("report-summary-line"));
    await expect(lines.filter({ hasText: "Gross profit" }).first()).toContainText(rs(sql!.gross));
    await expect(lines.filter({ hasText: "Expense: Report Transport" })).toContainText(rs(750)); // one line per expense category
    expect(Number(sql!.expenses)).toBeGreaterThanOrEqual(750);
  });

  test("statements reconcile and the cashbook leaves reversed entries out of active totals", async ({ page }) => {
    await login(page);
    await view(page, `report=shop-statement&${RANGE}`);
    await expect(v(page.getByTestId("report-needs"))).toContainText("Choose a shop");
    await view(page, `report=shop-statement&${RANGE}&shop=${ids.shopA}`);
    await expect(total(page, "debit")).toHaveText(rs(12000)); // the voided invoice is not a charge
    await expect(total(page, "credit")).toHaveText(rs(5000)); // the voided payment is not a credit
    await expect(total(page, "balance")).toHaveText(rs(7000));
    await view(page, `report=receivables&shop=${ids.shopA}`);
    await expect(total(page, "outstanding")).toHaveText(rs(7000)); // statement closing = outstanding now
    await view(page, `report=supplier-statement&${RANGE}&supplier=${ids.supplier}`);
    await expect(total(page, "balance")).toHaveText(rs(32000));
    await view(page, `report=payables&supplier=${ids.supplier}`);
    await expect(total(page, "outstanding")).toHaveText(rs(32000));

    await view(page, `report=cashbook&${RANGE}`);
    const sql = await queryOne<{ inn: string; out: string }>(
      `SELECT COALESCE(sum(amount) FILTER (WHERE direction = 'IN'), 0)::text AS inn, COALESCE(sum(amount) FILTER (WHERE direction = 'OUT'), 0)::text AS out
       FROM cashbook_entries e WHERE entry_date BETWEEN $1 AND $2 AND entry_type <> 'REVERSAL'
         AND NOT EXISTS (SELECT 1 FROM cashbook_entries r WHERE r.reversal_of_id = e.id)`,
      [FROM, TO],
    );
    await expect(total(page, "in")).toHaveText(rs(sql!.inn));
    await expect(total(page, "out")).toHaveText(rs(sql!.out));
    expect(Number(sql!.inn)).toBeGreaterThanOrEqual(5000);
    await expect(rows(page).filter({ hasText: "RCT-RPT-0002" }).first()).toBeVisible(); // shown, not counted

    await view(page, `report=expenses-by-category&${RANGE}`);
    await expect(rows(page).filter({ hasText: "Report Transport" })).toContainText(rs(750));
  });

  test("CSV and Excel exports carry the heading, filters and the same totals", async ({ page }) => {
    await login(page);
    await view(page, `report=sales-lines&${RANGE}&product=${ids.rice}`);
    const csv = await download(page, "csv-export");
    expect(csv.name).toBe(`sales-detail-invoice-lines_${FROM}_${TO}.csv`);
    const text = csv.bytes.toString("utf8");
    expect(text.charCodeAt(0)).toBe(0xfeff); // BOM: Excel reads the Sinhala correctly
    expect(text).toContain("Sales detail (invoice lines)");
    expect(text).toContain(`Period: `);
    expect(text).toContain("Product: Report Rice (RPT-RICE)");
    expect(text).toContain("Generated ");
    expect(text).toContain("වාර්තා සහල්");
    expect(text).toContain("15100.00");
    expect(text).not.toContain("INV-RPT-0003"); // default: valid invoices only

    await view(page, `report=profit-by-batch&${RANGE}&product=${ids.rice}`);
    const xlsx = await download(page, "excel-export");
    expect(xlsx.name).toMatch(/^batch-wise-profit_.*\.xlsx$/);
    const files = unzipSync(new Uint8Array(xlsx.bytes));
    const sheet = strFromU8(files["xl/worksheets/sheet1.xml"]);
    expect(sheet).toContain("<v>4900</v>");
    expect(sheet).toContain("B-RPT-2");

    // Statements need their shop for export too.
    const missing = await page.request.get(`/api/export/report?scope=reports&format=csv&report=shop-statement&${RANGE}`);
    expect(missing.status()).toBe(400);
  });

  test("print view, pagination and old report links", async ({ page }) => {
    await login(page);
    await page.goto(`/reports?report=statement&shop=${ids.shopA}&from=${FROM}&to=${TO}`);
    await expect(page).toHaveURL(/\/reports\/view\?report=shop-statement/);
    await expect(total(page, "balance")).toHaveText(rs(7000));
    await view(page, `report=movements&period=this-year`);
    await expect(v(page.getByTestId("report-title"))).toHaveText("Stock movements");
    await page.emulateMedia({ media: "print" });
    await expect(page.getByTestId("report-menu")).toBeHidden();
    await expect(page.getByTestId("period-picker")).toBeHidden();
    await expect(v(page.getByTestId("report-title"))).toBeVisible();
    await page.emulateMedia({ media: "screen" });
  });

  test("reports need login and fit on a phone", async ({ page, browser }) => {
    const context = await browser.newContext();
    const response = await context.request.get(`/api/export/report?scope=reports&format=csv&report=sales-lines`, { maxRedirects: 0 });
    expect([302, 303, 307, 308]).toContain(response.status());
    expect(response.headers().location).toMatch(/\/login/);
    await context.close();
    await page.goto("/reports/view?report=profit-loss");
    await expect(page).toHaveURL(/\/login\?next=/);

    await login(page);
    await page.setViewportSize({ width: 390, height: 844 });
    for (const path of [`/reports?${RANGE}`, `/reports/view?report=sales-lines&${RANGE}`, `/reports/view?report=batch-stock`, `/reports/view?report=cashbook&${RANGE}`]) {
      await page.goto(path);
      await expect(page.locator('[aria-busy="true"]').filter({ visible: true })).toHaveCount(0);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow, path).toBeLessThanOrEqual(0);
    }
    await expect(v(page.getByLabel("Choose a report"))).toBeVisible(); // the menu is a select on phones
    if (process.env.E2E_SCREENSHOTS) await page.screenshot({ path: `${process.env.E2E_SCREENSHOTS}/reports-phone.png`, fullPage: true });
  });
});
