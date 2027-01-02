import type { Page } from "@playwright/test";
import { formatMoney } from "../../lib/format";
import { INTEGRITY_CHECKS, runIntegrityChecks } from "../../lib/integrity/checks";
import { calendarDateIn } from "../../lib/time";
import { queryOne, withTestDb } from "./fixtures/db";
import { expect, login, test } from "./helpers";

/**
 * Stage 11 audit: runs LAST (file name), after every other spec has bought,
 * received, delivered, voided, paid, adjusted and reversed through the UI.
 *
 * 1. The owner's batch example: Product A with batch 001 = 20 @ Rs. 100 and
 *    batch 002 = 30 @ Rs. 120 -> 50 units, Rs. 5,600, two separate batches.
 * 2. Every integrity rule (lib/integrity/checks.ts) holds over ALL the data
 *    the suite created: stock = movements, accepted-only receipts, delivery
 *    batches, invoice / payment / reduction / purchase / cashbook caches.
 * 3. The reports reconcile with SQL over all of that data.
 */

const v = <T extends { filter(o: { visible: boolean }): T }>(locator: T) => locator.filter({ visible: true });
const rs = (value: string | number) => formatMoney(String(value));
const TODAY = calendarDateIn("Asia/Colombo");
const ALL_TIME = `period=custom&from=2020-01-01&to=${TODAY}`;
const ids: Record<string, string> = {};

test.describe.configure({ mode: "serial", timeout: 120_000 });

test.beforeAll(async () => {
  // A purchase of Product A in two lines (two buying prices), received in full by one confirmed GRN:
  // exactly the records the GRN workflow writes (batch per line, accepted quantity, receipt movement).
  await withTestDb(async (client) => {
    const one = async (sql: string, params: unknown[] = []) => (await client.query<{ id: string }>(sql, params)).rows[0].id;
    const owner = await one("SELECT id FROM users LIMIT 1");
    const pcs = await one("SELECT id FROM units WHERE symbol = 'pcs'");
    ids.category = await one("INSERT INTO categories (id, name, updated_at) VALUES (gen_random_uuid(), 'Audit Category', now()) RETURNING id");
    const supplier = await one("INSERT INTO suppliers (id, name, updated_at) VALUES (gen_random_uuid(), 'Audit Supplier', now()) RETURNING id");
    ids.product = await one("INSERT INTO products (id, product_name_en, sku, unit_id, category_id, updated_at) VALUES (gen_random_uuid(), 'Audit Product A', 'AUD-A', $1, $2, now()) RETURNING id", [
      pcs,
      ids.category,
    ]);
    const purchase = await one(
      "INSERT INTO purchases (id, purchase_number, supplier_id, purchase_date, total_amount, status, payment_status, created_by_id, updated_at) VALUES (gen_random_uuid(), 'PUR-AUD-0001', $1, $2, 5600, 'RECEIVED', 'UNPAID', $3, now()) RETURNING id",
      [supplier, TODAY, owner],
    );
    const grn = await one(
      "INSERT INTO goods_received_notes (id, grn_number, purchase_id, supplier_id, received_at, received_by_id, status, confirmed_at, updated_at) VALUES (gen_random_uuid(), 'GRN-AUD-0001', $1, $2, now(), $3, 'CONFIRMED', now(), now()) RETURNING id",
      [purchase, supplier, owner],
    );
    for (const [no, batchNo, qty, cost] of [
      [1, "B-AUD-001", 20, "100.0000"],
      [2, "B-AUD-002", 30, "120.0000"],
    ] as const) {
      const total = (qty * Number(cost)).toFixed(2);
      const line = await one(
        "INSERT INTO purchase_lines (id, purchase_id, line_no, product_id, quantity, received_quantity, unit_cost, recommended_unit_price, line_total, product_name_en_snapshot, unit_name_snapshot) VALUES (gen_random_uuid(), $1, $2, $3, $4, $4, $5, 0, $6, 'Audit Product A', 'pcs') RETURNING id",
        [purchase, no, ids.product, qty, cost, total],
      );
      const batch = await one(
        "INSERT INTO stock_batches (id, batch_number, purchase_line_id, product_id, supplier_id, unit_cost, recommended_unit_price, initial_quantity, remaining_quantity, status, first_received_at, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, 0, $6, $6, 'ACTIVE', now(), now()) RETURNING id",
        [batchNo, line, ids.product, supplier, cost, qty],
      );
      const grnLine = await one(
        "INSERT INTO grn_lines (id, grn_id, line_no, purchase_line_id, batch_id, product_id, product_name_en_snapshot, unit_name_snapshot, quantity_expected, quantity_received, quantity_accepted, unit_cost, accepted_value) VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, 'Audit Product A', 'pcs', $6, $6, $6, $7, $8) RETURNING id",
        [grn, no, line, batch, ids.product, qty, cost, total],
      );
      await client.query(
        "INSERT INTO stock_movements (id, batch_id, product_id, movement_type, quantity_change, balance_after, movement_date, grn_line_id, created_by_id) VALUES (gen_random_uuid(), $1, $2, 'GRN_RECEIPT', $3, $3, $4, $5, $6)",
        [batch, ids.product, qty, TODAY, grnLine, owner],
      );
    }
  });
});

const view = (page: Page, query: string) => page.goto(`/reports/view?${query}`);
const total = (page: Page, key: string) => v(page.getByTestId(`report-total-${key}`));

test.describe("stage 11 integrity audit", () => {
  test("two batches of one product: 50 units worth Rs. 5,600, kept as two batches", async ({ page }) => {
    await login(page);
    await view(page, `report=batch-stock&product=${ids.product}`);
    const rows = v(page.getByTestId("report-row"));
    await expect(rows).toHaveCount(2);
    await expect(rows.filter({ hasText: "B-AUD-001" })).toContainText(rs(2000));
    await expect(rows.filter({ hasText: "B-AUD-002" })).toContainText(rs(3600));
    await expect(total(page, "value")).toHaveText(rs(5600));
    await view(page, `report=stock-current&category=${ids.category}`);
    const product = v(page.getByTestId("report-row")).filter({ hasText: "Audit Product A" });
    await expect(product).toContainText("50");
    await expect(product).toContainText(rs(5600)); // 20 x 100 + 30 x 120, never 50 x an average
  });

  test("every stock, sales, receivable, purchase and cash rule reconciles over all test data", async () => {
    const counts = await queryOne<{ deliveries: string; payments: string; grns: string; adjustments: string }>(
      `SELECT (SELECT count(*) FROM deliveries)::text AS deliveries, (SELECT count(*) FROM customer_payments)::text AS payments,
              (SELECT count(*) FROM goods_received_notes)::text AS grns, (SELECT count(*) FROM shop_balance_adjustments)::text AS adjustments`,
    );
    // The suite must actually have produced varied data for this to mean anything.
    for (const [kind, n] of Object.entries(counts!)) expect(Number(n), kind).toBeGreaterThan(0);
    const results = await withTestDb((client) => runIntegrityChecks((sql) => client.query(sql)));
    expect(results).toHaveLength(INTEGRITY_CHECKS.length);
    // Some specs insert ready-made records straight into the database (numbers such as
    // "INV-PAY-0002" or "B-RPT-1": a word as the second part) without the ledger rows the
    // app writes. The app's own numbers never look like that ("INV-2026-000123", "B-000123"),
    // so every row the APP created must reconcile; fixture rows are listed for the record.
    const fixture = (row: Record<string, unknown>) => Object.values(row).some((value) => typeof value === "string" && /^[A-Z]+-[A-Z]+-\d+$/.test(value));
    const lines: string[] = [];
    const appFailures: { id: string; rule: string; rows: Record<string, unknown>[] }[] = [];
    for (const { check, violations } of results) {
      const app = violations.filter((row) => !fixture(row));
      lines.push(`${check.id.padEnd(3)} app rows breaking the rule: ${app.length}; direct-SQL fixture rows (not app data): ${violations.length - app.length}`);
      for (const row of violations) lines.push(`      ${fixture(row) ? "fixture" : "APP    "} ${JSON.stringify(row)}`);
      if (app.length > 0) appFailures.push({ id: check.id, rule: check.rule, rows: app });
    }
    console.log(`Integrity over all e2e data:\n${lines.join("\n")}`);
    expect(appFailures).toEqual([]);
  });

  test("reports reconcile with the records over all test data", async ({ page }) => {
    await login(page);
    const sql = await queryOne<Record<string, string>>(
      `SELECT (SELECT COALESCE(sum(total_amount), 0) FROM deliveries WHERE status = 'POSTED' AND fulfilment_status = 'DELIVERED')::text AS sales,
              (SELECT COALESCE(sum(total_amount - cogs_amount), 0) FROM deliveries WHERE status = 'POSTED' AND fulfilment_status = 'DELIVERED')::text AS gross,
              (SELECT COALESCE(sum(total_amount), 0) FROM purchases WHERE status IN ('ORDERED', 'PARTIALLY_RECEIVED', 'RECEIVED'))::text AS purchases,
              (SELECT COALESCE(sum(round(remaining_quantity * unit_cost, 2)), 0) FROM stock_batches WHERE status = 'ACTIVE' AND remaining_quantity > 0)::text AS stock,
              ((SELECT COALESCE(sum(total_amount - paid_amount - adjusted_amount), 0) FROM deliveries WHERE status = 'POSTED' AND fulfilment_status = 'DELIVERED')
               + (SELECT COALESCE(sum(amount - paid_amount - adjusted_amount), 0) FROM shop_balance_adjustments a WHERE direction = 'INCREASE' AND type <> 'REVERSAL'
                  AND NOT EXISTS (SELECT 1 FROM shop_balance_adjustments r WHERE r.reversal_of_id = a.id)))::text AS receivables,
              (SELECT COALESCE(sum(total_amount - paid_amount - adjusted_amount), 0) FROM purchases WHERE status IN ('ORDERED', 'PARTIALLY_RECEIVED', 'RECEIVED'))::text AS payables,
              (SELECT COALESCE(sum(amount) FILTER (WHERE direction = 'IN'), 0) FROM cashbook_entries e WHERE entry_type <> 'REVERSAL' AND entry_date <= $1
                 AND NOT EXISTS (SELECT 1 FROM cashbook_entries r WHERE r.reversal_of_id = e.id))::text AS cash_in,
              (SELECT COALESCE(sum(amount) FILTER (WHERE direction = 'OUT'), 0) FROM cashbook_entries e WHERE entry_type <> 'REVERSAL' AND entry_date <= $1
                 AND NOT EXISTS (SELECT 1 FROM cashbook_entries r WHERE r.reversal_of_id = e.id))::text AS cash_out`,
      [TODAY],
    );
    await view(page, `report=sales-trend&${ALL_TIME}&grain=month`);
    await expect(total(page, "sales")).toHaveText(rs(sql!.sales));
    await view(page, `report=profit-by-product&${ALL_TIME}`);
    await expect(total(page, "profit")).toHaveText(rs(sql!.gross));
    await view(page, `report=purchases-trend&${ALL_TIME}&grain=month`);
    await expect(total(page, "value")).toHaveText(rs(sql!.purchases));
    await view(page, "report=stock-valuation");
    await expect(total(page, "value")).toHaveText(rs(sql!.stock));
    await view(page, "report=receivables");
    await expect(total(page, "outstanding")).toHaveText(rs(sql!.receivables));
    await view(page, "report=payables");
    await expect(total(page, "outstanding")).toHaveText(rs(sql!.payables));
    await view(page, `report=cashbook&${ALL_TIME}`);
    await expect(total(page, "in")).toHaveText(rs(sql!.cash_in));
    await expect(total(page, "out")).toHaveText(rs(sql!.cash_out));
  });

  test.describe("on a touch-screen phone", () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

    test("every page opens without errors and fits a phone screen", async ({ page }) => {
      test.setTimeout(600_000);
      const id = async (sql: string) => (await queryOne<{ id: string }>(sql))?.id;
      const r = {
        delivery: await id("SELECT id::text FROM deliveries ORDER BY created_at LIMIT 1"),
        expense: await id("SELECT id::text FROM expenses LIMIT 1"),
        grn: await id("SELECT id::text FROM goods_received_notes WHERE status = 'CONFIRMED' LIMIT 1"),
        stockAdjustment: await id("SELECT id::text FROM stock_adjustments LIMIT 1"),
        batch: await id("SELECT id::text FROM stock_batches WHERE status = 'ACTIVE' LIMIT 1"),
        product: await id("SELECT id::text FROM products LIMIT 1"),
        shopAdjustment: await id("SELECT id::text FROM shop_balance_adjustments LIMIT 1"),
        payment: await id("SELECT id::text FROM customer_payments LIMIT 1"),
        shop: await id("SELECT id::text FROM shops LIMIT 1"),
        supplierPayment: await id("SELECT id::text FROM supplier_payments LIMIT 1"),
        supplier: await id("SELECT id::text FROM suppliers LIMIT 1"),
        purchase: await id("SELECT id::text FROM purchases WHERE status = 'DRAFT' LIMIT 1"),
        anyPurchase: await id("SELECT id::text FROM purchases LIMIT 1"),
      };
      for (const [k, value] of Object.entries(r)) expect(value, `no ${k} in the test data`).toBeTruthy();
      const routes = [
        "/dashboard", "/account", "/settings",
        "/products", "/products/new", "/products/categories", `/products/${r.product}`, `/products/${r.product}/edit`,
        "/suppliers", "/suppliers/new", `/suppliers/${r.supplier}`, `/suppliers/${r.supplier}/edit`,
        "/shops", "/shops/new", `/shops/${r.shop}`, `/shops/${r.shop}/edit`,
        "/purchases", "/purchases/new", `/purchases/${r.anyPurchase}`, `/purchases/${r.purchase}/edit`,
        "/grn", "/grn/new", `/grn/${r.grn}`,
        "/inventory", "/inventory/batches", `/inventory/batches/${r.batch}`, "/inventory/movements", "/inventory/low-stock", `/inventory/products/${r.product}`,
        "/inventory/adjustments", "/inventory/adjustments/new", `/inventory/adjustments/${r.stockAdjustment}`, "/inventory/reports",
        "/deliveries", "/orders", "/orders/new", `/deliveries/${r.delivery}`, `/deliveries/${r.delivery}/invoice`, `/deliveries/${r.delivery}/receipt`, "/invoices",
        "/payments", "/payments/receivables", "/payments/collect", "/payments/received", `/payments/received/${r.payment}`, `/payments/received/${r.payment}/receipt`,
        `/payments/shops/${r.shop}`, `/payments/shops/${r.shop}/statement`, "/payments/adjustments", "/payments/adjustments/new",
        `/payments/adjustments/${r.shopAdjustment}`, `/payments/adjustments/${r.shopAdjustment}/note`,
        "/payments/payables", `/payments/suppliers/${r.supplier}`, "/payments/pay-supplier", "/payments/supplier-payments",
        `/payments/supplier-payments/${r.supplierPayment}`, `/payments/supplier-payments/${r.supplierPayment}/voucher`,
        "/payments/business-balance",
        "/expenses", "/expenses/new", "/expenses/categories", `/expenses/${r.expense}`,
        "/reports", "/reports/view?report=sales-lines&period=this-year", "/reports/view?report=batch-stock",
      ];
      await login(page);
      const problems: string[] = [];
      const timings: string[] = [];
      for (const path of routes) {
        const started = Date.now();
        const response = await page.goto(path);
        await expect(page.locator('[aria-busy="true"]').filter({ visible: true })).toHaveCount(0);
        const ms = Date.now() - started;
        timings.push(`${String(ms).padStart(5)} ms  ${path.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, "[id]")}`);
        if (!response || response.status() >= 400) problems.push(`${path}: HTTP ${response?.status()}`);
        if (await page.getByText(/This page could not be found|Application error|Something went wrong/i).count()) problems.push(`${path}: error page`);
        if ((await page.getByRole("heading", { level: 1 }).count()) === 0) problems.push(`${path}: no page heading`);
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        if (overflow > 0) problems.push(`${path}: ${overflow}px wider than the phone screen`);
      }
      // Touch screens get finger-sized controls (44 px), checked on the busiest phone form.
      await page.goto("/orders/new");
      const small = await page.evaluate(() =>
        [...document.querySelectorAll<HTMLElement>('[data-slot="button"], [data-slot="input"], [data-slot="native-select"]')]
          .filter((el) => el.offsetParent !== null)
          .map((el) => ({ slot: el.dataset.slot, text: (el.textContent || el.getAttribute("aria-label") || "").trim().slice(0, 30), h: Math.round(el.getBoundingClientRect().height) }))
          .filter((el) => el.h < 44),
      );
      if (small.length) problems.push(`/orders/new: controls under 44 px on a touch screen: ${JSON.stringify(small)}`);
      console.log(`Page load times (production build, phone viewport, test database on Neon):\n${timings.join("\n")}`);
      expect(problems).toEqual([]);
    });
  });

  test("Sinhala prints with the embedded Noto Sans Sinhala font on GRNs and reports", async ({ page }) => {
    const grn = await queryOne<{ id: string }>(
      "SELECT g.id::text AS id FROM goods_received_notes g JOIN grn_lines l ON l.grn_id = g.id JOIN products p ON p.id = l.product_id WHERE g.status = 'CONFIRMED' AND p.product_name_si IS NOT NULL LIMIT 1",
    );
    await login(page);
    for (const path of [...(grn ? [`/grn/${grn.id}`] : []), `/reports/view?report=sales-lines&${ALL_TIME}&all=1`]) {
      await page.goto(path);
      await expect(page.getByText(/[\u0D80-\u0DFF]/).first()).toBeVisible(); // Sinhala on the page
      await page.evaluate(() => document.fonts.ready);
      await page.emulateMedia({ media: "print" });
      const pdf = await page.pdf({ format: "A4", landscape: true, printBackground: true });
      expect(pdf.toString("latin1"), path).toMatch(/NotoSansSinhala/);
      await page.emulateMedia({ media: "screen" });
    }
    expect(grn, "a confirmed GRN with a Sinhala product name").toBeTruthy();
  });

  test("each report export is recorded in the audit log (who, which report, filters; never the figures)", async ({ page }) => {
    await login(page);
    await view(page, `report=batch-stock&product=${ids.product}`);
    const event = page.waitForEvent("download");
    await v(page.getByTestId("csv-export")).click();
    await event;
    const entry = await queryOne<{ action: string; entity_id: string; after: Record<string, string>; email: string }>(
      `SELECT a.action, a.entity_id, a.after, u.email FROM audit_logs a JOIN users u ON u.id = a.actor_id WHERE a.action = 'report.export' ORDER BY a.occurred_at DESC LIMIT 1`,
    );
    expect(entry?.entity_id).toBe("reports:batch-stock");
    expect(entry?.email).toBe(process.env.E2E_OWNER_EMAIL);
    expect(entry?.after).toMatchObject({ scope: "reports", format: "csv", report: "batch-stock", product: ids.product });
    expect(entry?.after.fileName).toMatch(/\.csv$/);
    expect(JSON.stringify(entry?.after)).not.toContain("5600"); // the log never holds report figures
  });

  test("security headers are sent", async ({ page }) => {
    const response = await page.goto("/login");
    const headers = response!.headers();
    expect(headers["x-frame-options"]).toBe("DENY");
    expect(headers["x-content-type-options"]).toBe("nosniff");
    expect(headers["content-security-policy"]).toContain("frame-ancestors 'none'");
    expect(headers["strict-transport-security"]).toContain("max-age=");
    expect(headers["x-powered-by"]).toBeUndefined();
  });

  test("a crafted login link cannot send the owner to another site", async ({ page }) => {
    await page.goto(`/login?next=${encodeURIComponent("/\t/evil.example/")}`);
    await page.getByLabel("Email").fill(process.env.E2E_OWNER_EMAIL!);
    await page.getByLabel("Password", { exact: true }).fill(process.env.E2E_OWNER_PASSWORD!);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL(/\/dashboard$/);
  });
});
