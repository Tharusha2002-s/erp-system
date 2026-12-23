import type { Browser, Page } from "@playwright/test";
import { formatMoney, formatQuantity } from "../../lib/format";
import { calendarDateIn } from "../../lib/time";
import { queryOne, withTestDb } from "./fixtures/db";
import { OWNER, expect, fillLogin, login, test } from "./helpers";

/**
 * Stage 7: inventory & batches. Runs after the GRN spec (file order) with its
 * own supplier, category, products and ordered purchases; stock enters only
 * through real GRNs confirmed in the UI.
 *
 *   PUR-INV-0001  Sugar 50 kg @ 180.50 (B-INV-0001) + Matches 100 pcs @ 12.25 (B-INV-0002)
 *   PUR-INV-0002  Sugar 30 kg @ 195.75 (B-INV-0003)
 *   PUR-INV-0003  Candle 20 pcs @ 40.00 (B-INV-0004), ordered but never received
 *   Old Lamp: inactive product, no stock (must never raise an alert)
 */

const v = <T extends { filter(o: { visible: boolean }): T }>(locator: T) => locator.filter({ visible: true });
const toast = (page: Page, text: string | RegExp) => page.locator("[data-sonner-toast]").filter({ hasText: text });
const ids: Record<string, string> = {};

async function row<T extends Record<string, unknown>>(sql: string, params: unknown[] = []) {
  return (await queryOne<T>(sql, params))!;
}
const batch = (number: string) =>
  row<{ initial: string; remaining: string; cost: string; status: string }>(
    "SELECT initial_quantity::text AS initial, remaining_quantity::text AS remaining, unit_cost::text AS cost, status::text AS status FROM stock_batches WHERE batch_number = $1",
    [number],
  );

async function receive(page: Page, purchaseId: string, lines: Record<string, { received: string; damaged?: string; rejected?: string }>) {
  await page.goto(`/grn/new?purchase=${purchaseId}`);
  for (const [product, q] of Object.entries(lines)) {
    const item = v(page.getByTestId("grn-line")).filter({ has: page.getByText(new RegExp(`^\\d+\\. ${product}$`)) });
    await item.getByLabel("Received now").fill(q.received);
    if (q.damaged) await item.getByLabel("Damaged").fill(q.damaged);
    if (q.rejected) await item.getByLabel("Rejected").fill(q.rejected);
  }
  await page.getByRole("button", { name: "Confirm GRN" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Confirm GRN" }).click();
  await expect(toast(page, "GRN confirmed.")).toBeVisible();
}

type Adjustment = { product: string; batch: string; direction?: "increase" | "decrease"; quantity: string; reason: string; note?: string };

/** Fills the adjustment form (manual batch choice) and opens the review dialog. */
async function fillAdjustment(page: Page, a: Adjustment) {
  await page.goto(`/inventory/adjustments/new?product=${ids[a.product]}`);
  const form = v(page.locator("form")).filter({ has: page.getByTestId("batch-selector") });
  if (a.direction === "increase") await form.locator("label").filter({ hasText: /^Increase$/ }).click();
  await form.getByRole("radio", { name: new RegExp(`Batch ${a.batch}\\b`) }).check();
  await form.getByLabel(/^Quantity/).fill(a.quantity);
  await form.getByLabel("Reason").selectOption({ label: a.reason });
  await form.getByLabel("Explanation").fill(a.note ?? "Checked during stock count");
  await page.getByRole("button", { name: "Review adjustment" }).click();
}

async function adjust(page: Page, a: Adjustment) {
  await fillAdjustment(page, a);
  await page.getByRole("alertdialog").getByRole("button", { name: "Save adjustment" }).click();
  await expect(toast(page, "Stock adjusted.")).toBeVisible();
  await expect(page).toHaveURL(/\/inventory\/adjustments\/[0-9a-f-]{36}/);
}

async function signedIn(browser: Browser) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto("/login");
  await fillLogin(page, OWNER.email, OWNER.password);
  await expect(page).toHaveURL(/\/dashboard$/);
  return { context, page };
}

// Serial: every test builds on the stock left by the previous one, so stop at the first failure.
test.describe.configure({ mode: "serial", timeout: 120_000 });

test.beforeAll(async () => {
  await withTestDb(async (client) => {
    const one = async (sql: string, params: unknown[] = []) => (await client.query<{ id: string }>(sql, params)).rows[0].id;
    const owner = await one("SELECT id FROM users LIMIT 1");
    const pcs = await one("SELECT id FROM units WHERE symbol = 'pcs'");
    const kg = await one("SELECT id FROM units WHERE symbol = 'kg'");
    ids.supplier = await one("INSERT INTO suppliers (id, name, phone, updated_at) VALUES (gen_random_uuid(), 'Lanka Wholesale', '011 555 0202', now()) RETURNING id");
    ids.category = await one("INSERT INTO categories (id, name, updated_at) VALUES (gen_random_uuid(), 'Groceries', now()) RETURNING id");
    const product = (name: string, si: string | null, sku: string, unit: string, min: string, active = true) =>
      one(
        "INSERT INTO products (id, product_name_en, product_name_si, sku, unit_id, category_id, minimum_stock, is_active, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6, $7, now()) RETURNING id",
        [name, si, sku, unit, ids.category, min, active],
      );
    ids.sugar = await product("Sugar", "සීනි", "SUG001", kg, "20");
    ids.matches = await product("Matches", "ගිනිපෙට්ටි", "MAT001", pcs, "50");
    ids.candle = await product("Candle", null, "CAN001", pcs, "0");
    ids.lamp = await product("Old Lamp", null, "LAMP01", pcs, "5", false);

    const purchase = (number: string, total: string) =>
      one(
        "INSERT INTO purchases (id, purchase_number, supplier_id, purchase_date, total_amount, status, payment_status, created_by_id, updated_at) VALUES (gen_random_uuid(), $1, $2, CURRENT_DATE - 1, $3, 'ORDERED', 'UNPAID', $4, now()) RETURNING id",
        [number, ids.supplier, total, owner],
      );
    const line = async (purchaseId: string, lineNo: number, productId: string, name: string, unit: string, qty: string, cost: string, total: string, batchNumber: string) => {
      const lineId = await one(
        "INSERT INTO purchase_lines (id, purchase_id, line_no, product_id, quantity, unit_cost, recommended_unit_price, line_total, product_name_en_snapshot, unit_name_snapshot) VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, 0, $6, $7, $8) RETURNING id",
        [purchaseId, lineNo, productId, qty, cost, total, name, unit],
      );
      await client.query(
        "INSERT INTO stock_batches (id, batch_number, purchase_line_id, product_id, supplier_id, unit_cost, recommended_unit_price, status, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, 0, 'PENDING_RECEIPT', now())",
        [batchNumber, lineId, productId, ids.supplier, cost],
      );
    };
    ids.p1 = await purchase("PUR-INV-0001", "10250.00");
    await line(ids.p1, 1, ids.sugar, "Sugar", "Kilogram", "50", "180.5000", "9025.00", "B-INV-0001");
    await line(ids.p1, 2, ids.matches, "Matches", "Piece", "100", "12.2500", "1225.00", "B-INV-0002");
    ids.p2 = await purchase("PUR-INV-0002", "5872.50");
    await line(ids.p2, 1, ids.sugar, "Sugar", "Kilogram", "30", "195.7500", "5872.50", "B-INV-0003");
    ids.p3 = await purchase("PUR-INV-0003", "800.00");
    await line(ids.p3, 1, ids.candle, "Candle", "Piece", "20", "40.0000", "800.00", "B-INV-0004");
  });
});

test.describe("stock from GRNs", () => {
  test("accepted GRN quantities become separate batches at their own buying prices", async ({ page }) => {
    await login(page);
    await receive(page, ids.p1, { Sugar: { received: "40", damaged: "2", rejected: "1" }, Matches: { received: "100" } });
    await receive(page, ids.p2, { Sugar: { received: "30" } });

    // Damaged/rejected goods never became stock; each purchase line kept its own batch and price.
    expect(await batch("B-INV-0001")).toEqual({ initial: "37.000", remaining: "37.000", cost: "180.5000", status: "ACTIVE" });
    expect(await batch("B-INV-0003")).toEqual({ initial: "30.000", remaining: "30.000", cost: "195.7500", status: "ACTIVE" });
    expect(await batch("B-INV-0002")).toEqual({ initial: "100.000", remaining: "100.000", cost: "12.2500", status: "ACTIVE" });
    expect(await batch("B-INV-0004")).toEqual({ initial: "0.000", remaining: "0.000", cost: "40.0000", status: "PENDING_RECEIPT" });

    await page.goto("/inventory?q=Sugar");
    const sugar = v(page.getByTestId("stock-row")).filter({ hasText: "SUG001" });
    await expect(sugar.getByTestId("stock-available")).toHaveText("67 kg"); // 37 + 30
    await expect(sugar.getByTestId("stock-value")).toHaveText("Rs. 12,551.00"); // 37 x 180.50 + 30 x 195.75
    await expect(sugar).toContainText("In stock");

    await page.goto(`/inventory/products/${ids.sugar}`);
    const batches = v(page.getByTestId("product-batch-row"));
    await expect(batches).toHaveCount(2);
    await expect(batches.filter({ hasText: "B-INV-0001" })).toContainText("180.50");
    await expect(batches.filter({ hasText: "B-INV-0003" })).toContainText("195.75");
    await expect(v(page.getByTestId("product-available-value"))).toHaveText("67 kg");
  });

  test("a second, partial GRN adds to the same purchase line's batch and both receipts are traceable", async ({ page }) => {
    await login(page);
    await receive(page, ids.p1, { Sugar: { received: "8" } }); // 2 kg still outstanding
    expect(await batch("B-INV-0001")).toEqual({ initial: "45.000", remaining: "45.000", cost: "180.5000", status: "ACTIVE" });

    await page.goto("/inventory/batches?q=B-INV-0001");
    await v(page.getByTestId("batch-row")).getByRole("link", { name: "B-INV-0001", exact: true }).click();
    await expect(v(page.getByTestId("batch-ordered"))).toContainText("50 kg");
    await expect(v(page.getByTestId("batch-received"))).toContainText("48 kg"); // 40 + 8 physically received
    await expect(v(page.getByTestId("batch-accepted"))).toContainText("45 kg"); // 37 + 8 accepted
    await expect(v(page.getByTestId("batch-remaining"))).toContainText("45 kg");
    await expect(v(page.getByTestId("batch-cost"))).toContainText("180.50");
    await expect(v(page.getByTestId("batch-receipts")).locator("tbody tr")).toHaveCount(2);
    await expect(v(page.getByTestId("movement-row"))).toHaveCount(2);
    await expect(v(page.getByTestId("batch-ledger-check"))).toContainText("matching the remaining quantity");
  });

  test("batch list: search, supplier, status and date filters", async ({ page }) => {
    await login(page);
    await page.goto("/inventory/batches?q=B-INV");
    const rows = v(page.getByTestId("batch-row"));
    await expect(rows).toHaveCount(4);
    const first = rows.filter({ hasText: "B-INV-0003" });
    for (const text of ["Sugar", "Lanka Wholesale", "PUR-INV-0002", "GRN-", "195.75", "Rs. 5,872.50", "In stock"]) await expect(first).toContainText(text);

    await v(page.getByLabel("Filter by batch status")).selectOption({ label: "Awaiting receipt" });
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText("B-INV-0004");
    await v(page.getByLabel("Filter by batch status")).selectOption({ label: "In stock" });
    await expect(rows).toHaveCount(3);

    const grn = (await row<{ n: string }>("SELECT g.grn_number AS n FROM goods_received_notes g WHERE g.purchase_id = $1", [ids.p2])).n;
    await page.goto(`/inventory/batches?q=${grn}`);
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText("B-INV-0003");

    await page.goto(`/inventory/batches?supplier=${ids.supplier}`);
    await expect(rows).toHaveCount(4);
    await page.goto(`/inventory/batches?q=B-INV&to=2000-01-01`);
    await expect(v(page.getByText("No batches match your search"))).toBeVisible();
    await page.goto(`/inventory/batches?product=${ids.matches}`);
    await expect(rows).toHaveCount(1);
    await expect(v(page.getByRole("link", { name: /Remove product filter Matches/ }))).toBeVisible();
  });
});

test.describe("stock adjustments", () => {
  test("a decrease takes stock out of the chosen batch only, with a movement and an audit record", async ({ page }) => {
    await login(page);
    await page.goto(`/inventory/adjustments/new?product=${ids.sugar}`);
    // Manual selection: nothing is pre-selected.
    await expect(v(page.getByTestId("batch-option"))).toHaveCount(2);
    await expect(v(page.getByRole("radio", { checked: true }).and(page.locator('[name="batchId"]')))).toHaveCount(0);

    await fillAdjustment(page, { product: "sugar", batch: "B-INV-0003", quantity: "5", reason: "Damaged", note: "Bags split in storage" });
    await expect(page.getByRole("alertdialog")).toContainText("Remaining: 30 → 25 kg");
    await page.getByRole("alertdialog").getByRole("button", { name: "Save adjustment" }).click();
    await expect(toast(page, "Stock adjusted.")).toBeVisible();
    await expect(v(page.getByTestId("adjustment-change"))).toHaveText("−5 kg");
    await expect(v(page.getByTestId("adjustment-balance"))).toHaveText("30 → 25 kg");

    expect(await batch("B-INV-0003")).toEqual({ initial: "30.000", remaining: "25.000", cost: "195.7500", status: "ACTIVE" }); // received quantity untouched
    expect(await batch("B-INV-0001")).toMatchObject({ remaining: "45.000" }); // other batch untouched
    const record = await row<Record<string, string>>(
      `SELECT a.adjustment_number AS number, a.quantity_change::text AS change, a.reason::text AS reason, a.reason_note AS note,
              m.movement_type::text AS type, m.quantity_change::text AS moved, m.balance_after::text AS after,
              (SELECT count(*)::text FROM audit_logs l WHERE l.entity_id = a.id::text AND l.action = 'stock.adjust') AS audits
       FROM stock_adjustments a JOIN stock_movements m ON m.stock_adjustment_id = a.id
       JOIN stock_batches b ON b.id = a.batch_id WHERE b.batch_number = 'B-INV-0003'`,
    );
    expect(record).toMatchObject({ change: "-5.000", reason: "DAMAGED", note: "Bags split in storage", type: "ADJUSTMENT", moved: "-5.000", after: "25.000", audits: "1" });
    expect(record.number).toMatch(/^ADJ-\d{4}-\d{6}$/);
  });

  test("an increase (count correction) adds stock without changing the accepted GRN quantity", async ({ page }) => {
    await login(page);
    await adjust(page, { product: "matches", batch: "B-INV-0002", direction: "increase", quantity: "3", reason: "Stock count correction", note: "Found an extra carton" });
    await expect(v(page.getByTestId("adjustment-change"))).toHaveText("+3 pcs");
    expect(await batch("B-INV-0002")).toEqual({ initial: "100.000", remaining: "103.000", cost: "12.2500", status: "ACTIVE" });
  });

  test("invalid adjustments are rejected and the database refuses negative stock", async ({ page }) => {
    await login(page);
    await page.goto(`/inventory/adjustments/new?product=${ids.matches}`);
    const form = v(page.locator("form")).filter({ has: page.getByTestId("batch-selector") });
    await page.getByRole("button", { name: "Review adjustment" }).click();
    await expect(form.getByRole("alert")).toContainText("Choose the batch to adjust.");
    await form.getByRole("radio", { name: /Batch B-INV-0002\b/ }).check();
    await form.getByLabel(/^Quantity/).fill("1.5");
    await expect(form).toContainText("only allows whole numbers");
    await form.getByLabel(/^Quantity/).fill("104");
    await expect(form).toContainText("Only 103 pcs available in this batch.");
    await form.getByLabel(/^Quantity/).fill("2");
    await page.getByRole("button", { name: "Review adjustment" }).click();
    await expect(form.getByRole("alert")).toContainText("Choose a reason.");
    await form.getByLabel("Reason").selectOption({ label: "Lost or stolen" });
    await page.getByRole("button", { name: "Review adjustment" }).click();
    await expect(form.getByRole("alert")).toContainText("Explain the adjustment");
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    // Increases offer only count correction / other.
    await form.locator("label").filter({ hasText: /^Increase$/ }).click();
    await expect(form.getByLabel("Reason").locator("option")).toHaveText(["Choose a reason", "Stock count correction", "Other"]);
    expect(await batch("B-INV-0002")).toMatchObject({ remaining: "103.000" });

    // Database guards, whatever the application does.
    const refused = async (sql: string) =>
      withTestDb(async (client) => {
        try {
          await client.query(sql);
          return "accepted";
        } catch (error) {
          return (error as Error).message;
        }
      });
    expect(await refused("UPDATE stock_batches SET remaining_quantity = -1 WHERE batch_number = 'B-INV-0002'")).toMatch(/stock_batches_quantities/);
    expect(await refused("UPDATE stock_movements SET quantity_change = 999 WHERE batch_id = (SELECT id FROM stock_batches WHERE batch_number = 'B-INV-0002')")).toMatch(/append-only/);
    expect(
      await refused(
        "INSERT INTO stock_adjustments (id, adjustment_number, batch_id, adjustment_date, quantity_change, reason, reason_note, created_by_id) SELECT gen_random_uuid(), 'ADJ-X', id, CURRENT_DATE, 5, 'DAMAGED', 'x', (SELECT id FROM users LIMIT 1) FROM stock_batches WHERE batch_number = 'B-INV-0002'",
      ),
    ).toMatch(/stock_adjustments_reason_direction/);
  });

  test("a resubmitted adjustment form never adjusts twice", async ({ page }) => {
    await login(page);
    await fillAdjustment(page, { product: "sugar", batch: "B-INV-0001", quantity: "1", reason: "Expired", note: "Past best-before" });
    const posted = page.waitForRequest((r) => r.method() === "POST" && Boolean(r.headers()["next-action"]));
    await page.getByRole("alertdialog").getByRole("button", { name: "Save adjustment" }).click();
    const request = await posted;
    await expect(toast(page, "Stock adjusted.")).toBeVisible();
    const replay = await page.request.post(request.url(), { headers: request.headers(), data: request.postDataBuffer()! });
    expect(replay.status()).toBeLessThan(500);
    const counts = await row<Record<string, string>>(
      `SELECT (SELECT count(*)::text FROM stock_adjustments a JOIN stock_batches b ON b.id = a.batch_id WHERE b.batch_number = 'B-INV-0001') AS adjustments,
              (SELECT remaining_quantity::text FROM stock_batches WHERE batch_number = 'B-INV-0001') AS remaining`,
    );
    expect(counts).toEqual({ adjustments: "1", remaining: "44.000" });
  });

  test("two people taking the same stock at once can't oversell the batch", async ({ browser }) => {
    const [a, b] = await Promise.all([signedIn(browser), signedIn(browser)]);
    for (const { page } of [a, b]) {
      await fillAdjustment(page, { product: "matches", batch: "B-INV-0002", quantity: "60", reason: "Lost or stolen", note: "Concurrent test" }); // 103 in the batch
    }
    await Promise.all([a, b].map(({ page }) => page.getByRole("alertdialog").getByRole("button", { name: "Save adjustment" }).click()));
    const outcomes = await Promise.all(
      [a.page, b.page].map(async (p) => {
        const saved = v(p.getByTestId("adjustment-change"));
        const refused = v(p.getByText("Only 43 available in this batch"));
        await expect(saved.or(refused)).toBeVisible({ timeout: 30_000 });
        return (await saved.count()) > 0 ? "saved" : "refused";
      }),
    );
    expect(outcomes.sort()).toEqual(["refused", "saved"]);
    expect(await batch("B-INV-0002")).toMatchObject({ remaining: "43.000" });
    const n = await row<{ n: string }>("SELECT count(*)::text AS n FROM stock_adjustments WHERE reason_note = 'Concurrent test'");
    expect(n.n).toBe("1");
    await Promise.all([a.context.close(), b.context.close()]);
  });

  test("a mistaken adjustment is reversed by a new linked adjustment, never edited", async ({ page }) => {
    await login(page);
    await page.goto("/inventory/adjustments?q=Bags split");
    await v(page.getByTestId("adjustment-row")).getByRole("link").first().click();
    await v(page.getByRole("button", { name: "Reverse adjustment" })).click();
    await page.getByRole("dialog").getByLabel("Reason").fill("Bags were fine after re-check");
    await page.getByRole("dialog").getByRole("button", { name: "Reverse adjustment" }).click();
    await expect(toast(page, /Adjustment reversed by ADJ-/)).toBeVisible();
    await expect(v(page.getByTestId("reversal-link"))).toContainText("Reversed by");
    await expect(v(page.getByRole("button", { name: "Reverse adjustment" }))).toHaveCount(0);
    expect(await batch("B-INV-0003")).toMatchObject({ initial: "30.000", remaining: "30.000" });
    const pair = await row<Record<string, string>>(
      `SELECT o.quantity_change::text AS original, r.quantity_change::text AS reversal, r.reason::text AS reason
       FROM stock_adjustments o JOIN stock_adjustments r ON r.reversal_of_id = o.id WHERE o.reason_note = 'Bags split in storage'`,
    );
    expect(pair).toEqual({ original: "-5.000", reversal: "5.000", reason: "REVERSAL" });
  });
});

test.describe("movement history", () => {
  test("every stock change is in the ledger, and the ledger reconciles with every batch", async ({ page }) => {
    await login(page);
    await page.goto(`/inventory/movements?product=${ids.sugar}`);
    const rows = v(page.getByTestId("movement-row"));
    await expect(rows).toHaveCount(6); // GRN 37, GRN 30, GRN 8, -5, -1, +5 (reversal)
    await expect(rows.getByTestId("movement-type")).toHaveText(
      ["Adjustment increase", "Adjustment decrease", "Adjustment decrease", "GRN receipt", "GRN receipt", "GRN receipt"],
      { useInnerText: true },
    );
    await v(page.getByLabel("Filter by movement type")).selectOption({ label: "Adjustment decrease" });
    await expect(rows).toHaveCount(2);
    const damaged = rows.filter({ hasText: "Bags split" });
    await expect(damaged.getByTestId("movement-change")).toHaveText("−5 kg");
    await expect(damaged).toContainText("30"); // before
    await expect(damaged.getByTestId("movement-after")).toHaveText("25");
    await page.goto("/inventory/movements?q=B-INV-0002");
    await expect(rows).toHaveCount(3); // GRN 100, +3, -60 (the refused concurrent attempt left no trace)
    // Every batch of this spec: SUM(movements) = remaining, and each movement's balance follows the previous one.
    const broken = await row<{ n: string }>(
      `WITH m AS (
         SELECT b.batch_number, b.remaining_quantity, s.quantity_change, s.balance_after,
                SUM(s.quantity_change) OVER (PARTITION BY s.batch_id ORDER BY s.created_at, s.id) AS running
         FROM stock_movements s JOIN stock_batches b ON b.id = s.batch_id WHERE b.batch_number LIKE 'B-INV-%')
       SELECT (SELECT count(*) FROM m WHERE running <> balance_after)
            + (SELECT count(*) FROM stock_batches b WHERE b.batch_number LIKE 'B-INV-%'
                 AND b.remaining_quantity <> COALESCE((SELECT SUM(quantity_change) FROM stock_movements WHERE batch_id = b.id), 0)) AS n`,
    );
    expect(broken.n).toBe("0");
  });
});

test.describe("alerts and batch selection", () => {
  test("low-stock and out-of-stock alerts follow real quantities and reorder levels", async ({ page }) => {
    await login(page);
    // Scoped to this spec's category: other specs leave many empty products in the shared list.
    const lowStock = (query = "") => `/inventory/low-stock?category=${ids.category}${query}`;
    await page.goto(lowStock());
    const rows = v(page.getByTestId("low-stock-row"));
    await expect(rows.filter({ hasText: "CAN001" })).toContainText("Out of stock"); // ordered but nothing received
    await expect(rows.filter({ hasText: "MAT001" })).toContainText("Low stock"); // 43 <= 50
    await expect(rows.filter({ hasText: "SUG001" })).toHaveCount(0); // 74 > 20
    await expect(rows.filter({ hasText: "LAMP01" })).toHaveCount(0); // inactive products never alert

    // Raise Sugar's reorder level to 80: 74 kg available is now low.
    await page.goto(`/inventory/products/${ids.sugar}`);
    await v(page.getByRole("button", { name: "Set reorder level" })).click();
    await page.getByRole("dialog").getByLabel(/Reorder level/).fill("80");
    await page.getByRole("dialog").getByRole("button", { name: "Save level" }).click();
    await expect(toast(page, "Reorder level saved.")).toBeVisible();
    await expect(v(page.getByTestId("product-reorder-value"))).toHaveText("80 kg");
    await page.goto(lowStock("&stock=low"));
    await expect(rows.filter({ hasText: "SUG001" })).toContainText("Low stock");
    await expect(rows.filter({ hasText: "CAN001" })).toHaveCount(0);
    await page.goto(lowStock("&stock=out"));
    await expect(rows.filter({ hasText: "CAN001" })).toHaveCount(1);
    await expect(rows.filter({ hasText: "SUG001" })).toHaveCount(0);

    // Whole-number units reject fractional levels.
    await page.goto(`/inventory/products/${ids.matches}`);
    await v(page.getByRole("button", { name: "Set reorder level" })).click();
    await page.getByRole("dialog").getByLabel(/Reorder level/).fill("2.5");
    await page.getByRole("dialog").getByRole("button", { name: "Save level" }).click();
    await expect(page.getByRole("dialog").getByRole("alert")).toContainText("whole numbers");
  });

  test("batch selection offers only received batches, and only ones with stock for taking out", async ({ page }) => {
    await login(page);
    await adjust(page, { product: "sugar", batch: "B-INV-0003", quantity: "30", reason: "Returned to supplier", note: "Whole batch sent back" });
    expect(await batch("B-INV-0003")).toMatchObject({ remaining: "0.000", status: "ACTIVE" });

    await page.goto(`/inventory/adjustments/new?product=${ids.sugar}`);
    const depleted = v(page.getByRole("radio", { name: /Batch B-INV-0003\b/ }));
    await expect(depleted).toBeDisabled(); // decrease: nothing left to take out
    await expect(v(page.getByRole("radio", { name: /Batch B-INV-0001\b/ }))).toBeEnabled();
    await v(page.locator("form label")).filter({ hasText: /^Increase$/ }).click();
    await expect(depleted).toBeEnabled(); // a count correction may put stock back

    // A batch that was ordered but never received is never offered.
    await page.goto(`/inventory/adjustments/new?product=${ids.candle}`);
    await expect(v(page.getByText("No received stock to adjust"))).toBeVisible();
    await page.goto("/inventory/adjustments/new?q=CAN001");
    await expect(v(page.getByText("No matching products"))).toBeVisible();

    // A GRN whose stock has since left its batch can no longer be voided.
    const grn = (await row<{ id: string }>("SELECT id FROM goods_received_notes WHERE purchase_id = $1", [ids.p2])).id;
    await page.goto(`/grn/${grn}`);
    await expect(v(page.getByRole("button", { name: "Void GRN" }))).toHaveCount(0);
    await expect(v(page.getByText(/B-INV-0003 has been delivered or adjusted since this GRN/))).toBeVisible();
  });
});

test.describe("overview and reports", () => {
  test("the overview shows real database figures", async ({ page }) => {
    await login(page);
    const expected = await row<Record<string, string>>(
      `WITH stock AS (
         SELECT p.minimum_stock AS minimum, COALESCE(SUM(b.remaining_quantity) FILTER (WHERE b.status = 'ACTIVE'), 0) AS available
         FROM products p LEFT JOIN stock_batches b ON b.product_id = p.id WHERE p.is_active GROUP BY p.id)
       SELECT (SELECT count(*) FROM products WHERE is_active)::text AS products,
              (SELECT COALESCE(SUM(ROUND(remaining_quantity * unit_cost, 2)), 0) FROM stock_batches WHERE status = 'ACTIVE')::text AS value,
              (SELECT count(*) FROM stock_batches WHERE status = 'ACTIVE' AND remaining_quantity > 0)::text AS batches,
              (SELECT count(*) FROM stock WHERE available > 0 AND available <= minimum)::text AS low,
              (SELECT count(*) FROM stock WHERE available <= 0)::text AS out,
              (SELECT count(*) FROM stock_batches b WHERE b.remaining_quantity <> COALESCE((SELECT SUM(quantity_change) FROM stock_movements WHERE batch_id = b.id), 0))::text AS unreconciled`,
    );
    await page.goto("/inventory");
    await expect(v(page.getByTestId("inv-products-value"))).toHaveText(expected.products);
    await expect(v(page.getByTestId("inv-value-value"))).toHaveText(formatMoney(expected.value));
    await expect(v(page.getByTestId("inv-batches-value"))).toHaveText(expected.batches);
    await expect(v(page.getByTestId("inv-low-value"))).toHaveText(expected.low);
    await expect(v(page.getByTestId("inv-out-value"))).toHaveText(expected.out);
    // The ledger check reports exactly the batches whose quantity doesn't match their movements
    // (the dashboard spec seeds two batches directly, without movements).
    const check = v(page.getByTestId("ledger-check"));
    if (expected.unreconciled === "0") await expect(check).toContainText("matches its movement history");
    else await expect(check).toContainText(`${expected.unreconciled} batch`);
    // The alerts card counts every low and out-of-stock product; recent movements are real rows.
    await expect(v(page.getByTestId("stock-alerts"))).toContainText(`All ${Number(expected.low) + Number(expected.out)}`);
    await expect(v(page.getByTestId("recent-movements"))).toContainText("B-INV-0003");
    // Search, category and stock-status filters on the product list.
    await page.goto(`/inventory?category=${ids.category}`);
    await expect(v(page.getByTestId("stock-row"))).toHaveCount(3); // Old Lamp is inactive
    await v(page.getByLabel("Filter by product status")).selectOption({ label: "All products" });
    await expect(v(page.getByTestId("stock-row"))).toHaveCount(4);
    await v(page.getByLabel("Filter by stock status")).selectOption({ label: "Out of stock" });
    await expect(v(page.getByTestId("stock-row"))).toHaveCount(2); // Candle and the inactive lamp
    await page.goto("/inventory?q=සීනි");
    await expect(v(page.getByTestId("stock-row"))).toHaveCount(1);
  });

  test("inventory reports show values at buying cost that match the batches", async ({ page }) => {
    await login(page);
    const total = (await row<{ v: string }>("SELECT COALESCE(SUM(ROUND(remaining_quantity * unit_cost, 2)), 0)::text AS v FROM stock_batches WHERE status = 'ACTIVE'")).v;
    await page.goto("/inventory/reports?report=valuation");
    await expect(v(page.getByTestId("report-title"))).toHaveText("Stock valuation");
    await expect(v(page.getByTestId("valuation-total"))).toHaveText(formatMoney(total));
    await expect(v(page.getByTestId("valuation-by-supplier"))).toContainText("Lanka Wholesale");

    // Batch-wise for this supplier: B-INV-0001 44 kg x 180.50 + B-INV-0002 43 pcs x 12.25.
    await page.goto(`/inventory/reports?report=batches&supplier=${ids.supplier}`);
    await expect(v(page.getByTestId("report-row"))).toHaveCount(2);
    await expect(v(page.getByTestId("report-total"))).toHaveText("Rs. 8,468.75"); // 7,942.00 + 526.75

    await page.goto(`/inventory/reports?report=current&category=${ids.category}`);
    await expect(v(page.getByTestId("report-row"))).toHaveCount(3);
    await expect(v(page.getByTestId("report-total"))).toHaveText("Rs. 8,468.75");
    await page.goto(`/inventory/reports?report=out&category=${ids.category}`);
    await expect(v(page.getByTestId("report-row"))).toHaveCount(1);
    await expect(v(page.getByTestId("report-row"))).toContainText("Candle");
    await page.goto(`/inventory/reports?report=low&category=${ids.category}`);
    await expect(v(page.getByTestId("report-row"))).toHaveCount(2); // Sugar (level 80) and Matches

    // Movement report (this month to today, business time zone): decreases total what the ledger holds.
    const today = calendarDateIn("Asia/Colombo");
    const out = (
      await row<{ q: string }>(
        "SELECT (-SUM(quantity_change))::text AS q FROM stock_movements WHERE movement_type = 'ADJUSTMENT' AND quantity_change < 0 AND movement_date BETWEEN $1::date AND $2::date",
        [`${today.slice(0, 7)}-01`, today],
      )
    ).q;
    expect(Number(out)).toBeGreaterThanOrEqual(96); // this spec alone: 5 + 1 + 60 + 30
    await page.goto("/inventory/reports?report=movements&type=ADJUSTMENT_OUT");
    await expect(v(page.getByTestId("movement-total-ADJUSTMENT_OUT"))).toContainText(`−${formatQuantity(out)}`);
    await expect(v(page.getByTestId("report-row")).first()).toContainText("Adjustment decrease");
    await page.emulateMedia({ media: "print" });
    await expect(page.getByRole("complementary")).toBeHidden();
    await expect(v(page.getByRole("button", { name: "Print / PDF" }))).toHaveCount(0);
    await expect(v(page.getByTestId("report-header"))).toContainText("Internal report, contains buying costs");
    const pdf = await page.pdf({ format: "A4" });
    expect(pdf.subarray(0, 4).toString()).toBe("%PDF");
    if (process.env.E2E_SCREENSHOTS) {
      await page.emulateMedia({ media: "screen" });
      for (const [name, path] of [
        ["inventory", "/inventory"],
        ["inventory-product", `/inventory/products/${ids.sugar}`],
        ["inventory-batches", "/inventory/batches?q=B-INV"],
        ["inventory-movements", "/inventory/movements?q=B-INV"],
        ["inventory-low-stock", "/inventory/low-stock"],
        ["inventory-valuation", "/inventory/reports?report=valuation"],
        ["inventory-adjust", `/inventory/adjustments/new?product=${ids.sugar}`],
      ] as const) {
        await page.goto(path);
        await expect(page.getByRole("main")).toBeVisible();
        await page.screenshot({ path: `${process.env.E2E_SCREENSHOTS}/${name}.png`, fullPage: true });
      }
    }
  });

  test("inventory pages require login and fit on a phone", async ({ page }) => {
    await page.goto("/inventory/batches");
    await expect(page).toHaveURL(`/login?next=${encodeURIComponent("/inventory/batches")}`);
    await page.setViewportSize({ width: 390, height: 844 });
    await login(page);
    const batchId = (await row<{ id: string }>("SELECT id FROM stock_batches WHERE batch_number = 'B-INV-0001'")).id;
    for (const path of [
      "/inventory",
      `/inventory/products/${ids.sugar}`,
      "/inventory/batches",
      `/inventory/batches/${batchId}`,
      "/inventory/movements",
      "/inventory/adjustments",
      `/inventory/adjustments/new?product=${ids.sugar}`,
      "/inventory/low-stock",
      "/inventory/reports?report=batches",
    ]) {
      await page.goto(path);
      await expect(page.getByRole("main")).toBeVisible();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow, `${path} should not scroll sideways`).toBeLessThanOrEqual(0);
    }
    if (process.env.E2E_SCREENSHOTS) {
      await page.goto("/inventory");
      await page.screenshot({ path: `${process.env.E2E_SCREENSHOTS}/inventory-phone.png`, fullPage: true });
    }
  });
});
