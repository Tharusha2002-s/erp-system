import type { Page } from "@playwright/test";
import { queryOne, withTestDb } from "./fixtures/db";
import { FIXTURE_DATES } from "./fixtures/dashboard-data";
import { OWNER, expect, fillLogin, login, pageHeading, test } from "./helpers";

/**
 * Stage 6: GRN (goods receiving). Runs after the master-data and purchase
 * specs (file order; stock.spec.ts follows). Uses its own
 * supplier, products and ordered purchases so earlier specs' figures stay
 * untouched:
 *   PUR-GRN-0001  Tea 24 pcs @ 208.3333 (= 5,000.00) + Dhal 10 kg @ 150 (= 1,500.00)
 *   PUR-GRN-0002  Tea 10 pcs @ 100 (= 1,000.00)
 */

const v = <T extends { filter(o: { visible: boolean }): T }>(locator: T) => locator.filter({ visible: true });
const toast = (page: Page, text: string | RegExp) => page.locator("[data-sonner-toast]").filter({ hasText: text });
const ids: Record<string, string> = {};
let grn1 = "";
let grn2 = "";

/** The GRN form line for a product (matched on its numbered title). */
function grnLine(page: Page, product: string) {
  const item = v(page.getByTestId("grn-line")).filter({ hasText: new RegExp(`\\d+\\. ${product}\\b`) });
  return {
    item,
    received: item.getByLabel("Received now"),
    damaged: item.getByLabel("Damaged"),
    rejected: item.getByLabel("Rejected"),
    accepted: item.getByTestId("grn-accepted"),
    value: item.getByTestId("grn-accepted-value"),
    note: item.getByLabel(/Discrepancy note/),
    close: item.getByRole("checkbox", { name: /No more will be delivered/ }),
  };
}

async function confirm(page: Page) {
  await page.getByRole("button", { name: "Confirm GRN" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Confirm GRN" }).click();
}

async function row<T extends Record<string, unknown>>(sql: string, params: unknown[] = []) {
  return (await queryOne<T>(sql, params))!;
}

// Serial: tests build on each other's records and on one beforeAll fixture; after a
// failure the rest are reported as "did not run" instead of failing in confusing
// ways (and re-running the fixture inserts in a fresh worker).
test.describe.configure({ mode: "serial", timeout: 90_000 });

test.beforeAll(async () => {
  await withTestDb(async (client) => {
    const one = async (sql: string, params: unknown[] = []) => (await client.query<{ id: string }>(sql, params)).rows[0].id;
    const owner = await one("SELECT id FROM users LIMIT 1");
    const pcs = await one("SELECT id FROM units WHERE symbol = 'pcs'");
    const kg = await one("SELECT id FROM units WHERE symbol = 'kg'");
    ids.supplier = await one("INSERT INTO suppliers (id, name, address, phone, updated_at) VALUES (gen_random_uuid(), 'Fresh Foods Ltd', '5 Harbour Road, Colombo 15', '011 555 0101', now()) RETURNING id");
    ids.tea = await one("INSERT INTO products (id, product_name_en, product_name_si, sku, unit_id, updated_at) VALUES (gen_random_uuid(), 'Tea', 'තේ', 'TEA001', $1, now()) RETURNING id", [pcs]);
    ids.dhal = await one("INSERT INTO products (id, product_name_en, product_name_si, sku, unit_id, updated_at) VALUES (gen_random_uuid(), 'Dhal', 'පරිප්පු', 'DHAL001', $1, now()) RETURNING id", [kg]);

    const purchase = async (number: string, total: string) =>
      one(
        "INSERT INTO purchases (id, purchase_number, supplier_id, purchase_date, total_amount, status, payment_status, created_by_id, updated_at) VALUES (gen_random_uuid(), $1, $2, CURRENT_DATE - 1, $3, 'ORDERED', 'UNPAID', $4, now()) RETURNING id",
        [number, ids.supplier, total, owner],
      );
    const lineWithBatch = async (purchaseId: string, lineNo: number, product: string, name: string, si: string, unit: string, qty: string, cost: string, total: string, batch: string) => {
      const lineId = await one(
        "INSERT INTO purchase_lines (id, purchase_id, line_no, product_id, quantity, unit_cost, recommended_unit_price, line_total, product_name_en_snapshot, product_name_si_snapshot, unit_name_snapshot) VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, 0, $6, $7, $8, $9) RETURNING id",
        [purchaseId, lineNo, product, qty, cost, total, name, si, unit],
      );
      await client.query(
        "INSERT INTO stock_batches (id, batch_number, purchase_line_id, product_id, supplier_id, unit_cost, recommended_unit_price, status, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, 0, 'PENDING_RECEIPT', now())",
        [batch, lineId, product, ids.supplier, cost],
      );
    };
    ids.p1 = await purchase("PUR-GRN-0001", "6500.00");
    await lineWithBatch(ids.p1, 1, ids.tea, "Tea", "තේ", "Piece", "24", "208.3333", "5000.00", "B-GRN-0001");
    await lineWithBatch(ids.p1, 2, ids.dhal, "Dhal", "පරිප්පු", "Kilogram", "10", "150.0000", "1500.00", "B-GRN-0002");
    ids.p2 = await purchase("PUR-GRN-0002", "1000.00");
    await lineWithBatch(ids.p2, 1, ids.tea, "Tea", "තේ", "Piece", "10", "100.0000", "1000.00", "B-GRN-0003");
  });
});

test.describe("receiving goods", () => {
  test("eligible purchases are offered for receiving", async ({ page }) => {
    await login(page);
    await page.goto("/grn");
    await expect(pageHeading(page, "GRN")).toBeVisible();
    await expect(v(page.getByText("No GRNs yet"))).toBeVisible();

    await v(page.getByRole("link", { name: "Receive goods" })).click();
    const list = v(page.getByTestId("receivable-purchases"));
    await expect(list).toContainText("PUR-GRN-0001");
    await expect(list).toContainText("PUR-GRN-0002");
    await expect(list).not.toContainText("PUR-TEST-0001"); // fully received fixture purchase
    await v(page.getByRole("searchbox", { name: "Search purchases to receive" })).fill("GRN-0002");
    await expect(page).toHaveURL(/q=GRN-0002/);
    await expect(list).not.toContainText("PUR-GRN-0001");
  });

  test("partial delivery with damaged and rejected goods: only accepted goods become stock", async ({ page }) => {
    await login(page);
    await page.goto(`/grn/new?purchase=${ids.p1}`);
    const tea = grnLine(page, "Tea");
    await expect(tea.item.getByTestId("grn-line-quantities")).toContainText("24 pcs");
    await tea.received.fill("20");
    await tea.damaged.fill("2");
    await tea.rejected.fill("1");
    await tea.note.fill("2 packs crushed, 1 wrong blend");
    await expect(tea.accepted).toHaveText("17 pcs");
    await expect(tea.value).toHaveText("Rs. 3,541.67"); // 17 x 208.3333
    await v(page.getByLabel("Supplier delivery note / invoice")).fill("DN-7781");
    await confirm(page);

    await expect(page).toHaveURL(/\/grn\/[0-9a-f-]{36}/);
    await expect(toast(page, "GRN confirmed.")).toBeVisible();
    grn1 = page.url().split("/grn/")[1].split("?")[0];
    const doc = v(page.getByTestId("grn-document"));
    await expect(doc.getByTestId("grn-doc-number")).toHaveText(/^GRN-\d{4}-\d{6}$/);
    await expect(doc.getByTestId("grn-doc-total-received")).toHaveText("20");
    await expect(doc.getByTestId("grn-doc-total-accepted")).toHaveText("17");
    await expect(doc.getByTestId("grn-doc-discrepancies")).toContainText("2 damaged; 1 rejected; 4 short (still outstanding); 2 packs crushed, 1 wrong blend");
    await expect(doc).toContainText("තේ");
    await expect(doc).toContainText("DN-7781");

    const db = await row<Record<string, string>>(
      `SELECT b.initial_quantity::text AS initial, b.remaining_quantity::text AS remaining, b.status::text AS batch,
              pl.received_quantity::text AS received, p.status::text AS purchase, p.adjusted_amount::text AS adjusted,
              (SELECT string_agg(m.movement_type::text || ':' || m.quantity_change::text || ':' || m.balance_after::text, ',') FROM stock_movements m WHERE m.batch_id = b.id) AS movements,
              (SELECT string_agg(a.type::text || ':' || a.amount::text, ',') FROM purchase_adjustments a WHERE a.purchase_id = p.id) AS adjustments
       FROM stock_batches b JOIN purchase_lines pl ON pl.id = b.purchase_line_id JOIN purchases p ON p.id = pl.purchase_id
       WHERE b.batch_number = 'B-GRN-0001'`,
    );
    expect(db).toEqual({
      initial: "17.000",
      remaining: "17.000",
      batch: "ACTIVE",
      received: "20.000",
      purchase: "PARTIALLY_RECEIVED",
      adjusted: "625.00", // 3 damaged/rejected x 208.3333, deducted from the payable
      movements: "GRN_RECEIPT:17.000:17.000",
      adjustments: "GRN_REJECTION:625.00",
    });

    await page.goto(`/products/${ids.tea}`);
    await expect(v(page.getByTestId("product-available"))).toHaveText("17 pcs"); // damaged/rejected excluded
  });

  test("a second GRN for the same purchase: short line closed, purchase fully received", async ({ page }) => {
    await login(page);
    await page.goto(`/purchases/${ids.p1}`);
    await v(page.getByRole("link", { name: "Receive goods" })).click();
    const tea = grnLine(page, "Tea");
    await expect(tea.item.getByTestId("grn-line-quantities")).toContainText("4 pcs"); // remaining after GRN 1
    await tea.received.fill("3");
    await tea.close.check();
    await grnLine(page, "Dhal").received.fill("10");
    await expect(v(page.getByTestId("grn-total-accepted"))).toHaveText("13");
    await confirm(page);
    await expect(toast(page, "GRN confirmed.")).toBeVisible();
    grn2 = page.url().split("/grn/")[1].split("?")[0];
    expect(grn2).not.toBe(grn1);

    const db = await row<Record<string, string>>(
      `SELECT p.status::text AS purchase, p.adjusted_amount::text AS adjusted,
              (SELECT b.remaining_quantity::text FROM stock_batches b WHERE b.batch_number = 'B-GRN-0001') AS tea_batch,
              (SELECT b.remaining_quantity::text FROM stock_batches b WHERE b.batch_number = 'B-GRN-0002') AS dhal_batch,
              (SELECT count(*) FROM stock_movements m JOIN stock_batches b ON b.id = m.batch_id WHERE b.batch_number = 'B-GRN-0001' AND m.movement_type = 'GRN_RECEIPT')::text AS tea_receipts,
              (SELECT received_quantity::text || '+' || closed_quantity::text FROM purchase_lines WHERE purchase_id = p.id AND line_no = 1) AS tea_line,
              (SELECT count(*) FROM goods_received_notes g WHERE g.purchase_id = p.id)::text AS grns
       FROM purchases p WHERE p.id = $1`,
      [ids.p1],
    );
    // Same batch (same purchase line and cost), two separately identifiable receipts.
    expect(db).toEqual({ purchase: "RECEIVED", adjusted: "833.33", tea_batch: "20.000", dhal_batch: "10.000", tea_receipts: "2", tea_line: "23.000+1.000", grns: "2" });

    await page.goto(`/purchases/${ids.p1}`);
    await expect(v(page.getByText("Received", { exact: true })).first()).toBeVisible();
    await expect(v(page.getByText("1 closed short"))).toBeVisible();
    await expect(v(page.getByRole("link", { name: "Receive goods" }))).toHaveCount(0);
    await expect(v(page.getByTestId("purchase-grns")).getByRole("link")).toHaveCount(2);
    await expect(v(page.getByTestId("purchase-outstanding"))).toHaveText("Rs. 5,666.67"); // 6,500 - 625 - 208.33
  });

  test("over-receiving is rejected; completed purchases can't receive more", async ({ page }) => {
    await login(page);
    await page.goto(`/grn/new?purchase=${ids.p1}`);
    await expect(v(page.getByText("Everything on this purchase has been received."))).toBeVisible();

    await page.goto(`/grn/new?purchase=${ids.p2}`);
    const tea = grnLine(page, "Tea");
    await tea.received.fill("11");
    await expect(tea.item.getByText("More than the 10 pcs still outstanding.")).toBeVisible();
    await confirm(page);
    await expect(v(page.getByText("Only 10 left to receive."))).toBeVisible();
    expect(await row<{ n: string }>("SELECT count(*)::text AS n FROM goods_received_notes WHERE purchase_id = $1", [ids.p2])).toEqual({ n: "0" });
  });

  test("a resubmitted form never receives twice", async ({ page }) => {
    await login(page);
    await page.goto(`/grn/new?purchase=${ids.p2}`);
    await grnLine(page, "Tea").received.fill("4");
    const posted = page.waitForRequest((r) => r.method() === "POST" && Boolean(r.headers()["next-action"]));
    await confirm(page);
    const request = await posted;
    await expect(toast(page, "GRN confirmed.")).toBeVisible();

    // Replay the exact same submission (same one-time request id), as a double click or retry would.
    const replay = await page.request.post(request.url(), { headers: request.headers(), data: request.postDataBuffer()! });
    expect(replay.status()).toBeLessThan(500);
    const counts = await row<Record<string, string>>(
      `SELECT (SELECT count(*) FROM goods_received_notes WHERE purchase_id = $1)::text AS grns,
              (SELECT received_quantity::text FROM purchase_lines WHERE purchase_id = $1) AS received,
              (SELECT remaining_quantity::text FROM stock_batches WHERE batch_number = 'B-GRN-0003') AS stock`,
      [ids.p2],
    );
    expect(counts).toEqual({ grns: "1", received: "4.000", stock: "4.000" });
  });

  test("two people receiving the same goods at once can't over-receive", async ({ browser }) => {
    const open = async () => {
      const context = await browser.newContext();
      const page = await context.newPage();
      await page.goto("/login");
      await fillLogin(page, OWNER.email, OWNER.password);
      await expect(page).toHaveURL(/\/dashboard$/);
      await page.goto(`/grn/new?purchase=${ids.p2}`);
      await grnLine(page, "Tea").received.fill("6"); // all that's left (10 - 4)
      return { page, context };
    };
    const [a, b] = await Promise.all([open(), open()]);
    await Promise.all([confirm(a.page), confirm(b.page)]);
    const outcomes = await Promise.all(
      [a.page, b.page].map(async (p) => {
        await p.waitForURL(/\/grn\/[0-9a-f-]{36}|\/grn\/new/, { timeout: 30_000 });
        await expect(v(p.getByTestId("grn-document")).or(v(p.getByText(/been received|left to receive/)))).toBeVisible();
        return (await v(p.getByTestId("grn-document")).count()) > 0 ? "created" : "rejected";
      }),
    );
    expect(outcomes.sort()).toEqual(["created", "rejected"]);
    const db = await row<Record<string, string>>(
      `SELECT (SELECT count(*) FROM goods_received_notes WHERE purchase_id = $1)::text AS grns,
              (SELECT received_quantity::text FROM purchase_lines WHERE purchase_id = $1) AS received,
              (SELECT remaining_quantity::text FROM stock_batches WHERE batch_number = 'B-GRN-0003') AS stock,
              (SELECT status::text FROM purchases WHERE id = $1) AS status`,
      [ids.p2],
    );
    expect(db).toEqual({ grns: "2", received: "10.000", stock: "10.000", status: "RECEIVED" });
    await Promise.all([a.context.close(), b.context.close()]);
  });
});

test.describe("GRN records", () => {
  test("voiding a GRN reverses its stock, quantities and deductions", async ({ page }) => {
    await login(page);
    await page.goto(`/grn/${grn1}`);
    await page.getByRole("button", { name: "Void GRN" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "Void GRN" }).click();
    await expect(dialog.getByText("Enter a reason for voiding (at least 3 characters).")).toBeVisible();
    await dialog.getByLabel("Reason").fill("Entered against the wrong delivery");
    await dialog.getByRole("button", { name: "Void GRN" }).click();
    await expect(toast(page, "GRN voided.")).toBeVisible();
    await expect(v(page.getByTestId("grn-document"))).toContainText("VOID");
    await expect(v(page.getByRole("button", { name: "Void GRN" }))).toHaveCount(0);

    const db = await row<Record<string, string>>(
      `SELECT g.status::text AS grn, p.status::text AS purchase, p.adjusted_amount::text AS adjusted,
              (SELECT initial_quantity::text || '/' || remaining_quantity::text FROM stock_batches WHERE batch_number = 'B-GRN-0001') AS tea_batch,
              (SELECT received_quantity::text FROM purchase_lines WHERE purchase_id = p.id AND line_no = 1) AS tea_received,
              (SELECT string_agg(m.movement_type::text || ':' || m.quantity_change::text, ',' ORDER BY m.created_at) FROM stock_movements m JOIN stock_batches b ON b.id = m.batch_id WHERE b.batch_number = 'B-GRN-0001') AS movements,
              (SELECT string_agg(a.type::text || ':' || a.status::text, ',' ORDER BY a.created_at) FROM purchase_adjustments a WHERE a.purchase_id = p.id) AS adjustments
       FROM goods_received_notes g JOIN purchases p ON p.id = g.purchase_id WHERE g.id = $1`,
      [grn1],
    );
    expect(db).toEqual({
      grn: "VOIDED",
      purchase: "PARTIALLY_RECEIVED", // 3 received + 1 closed of 24
      adjusted: "208.33", // the GRN-1 rejection deduction was reversed
      tea_batch: "3.000/3.000",
      tea_received: "3.000",
      movements: "GRN_RECEIPT:17.000,GRN_RECEIPT:3.000,GRN_REVERSAL:-17.000",
      adjustments: "GRN_REJECTION:VOIDED,GRN_SHORTAGE:POSTED",
    });
    await page.goto(`/purchases/${ids.p1}`);
    await expect(v(page.getByRole("link", { name: "Receive goods" }))).toBeVisible(); // outstanding again
  });

  test("a GRN whose stock was already used can't be voided", async ({ page }) => {
    // Simulate 8 of the 10 leaving the batch, recorded the way every stock change must be:
    // an adjustment, its ledger movement and the batch quantity, together.
    await withTestDb((client) =>
      client.query(`
        WITH b AS (SELECT id, product_id FROM stock_batches WHERE batch_number = 'B-GRN-0003'),
        a AS (
          INSERT INTO stock_adjustments (id, adjustment_number, batch_id, adjustment_date, quantity_change, reason, reason_note, created_by_id)
          SELECT gen_random_uuid(), 'ADJ-GRN-TEST', b.id, CURRENT_DATE, -8, 'LOST_OR_STOLEN', 'Simulated stock use', (SELECT id FROM users LIMIT 1) FROM b
          RETURNING id, batch_id, created_by_id
        ),
        m AS (
          INSERT INTO stock_movements (id, batch_id, product_id, movement_type, quantity_change, balance_after, movement_date, stock_adjustment_id, reason, created_by_id)
          SELECT gen_random_uuid(), a.batch_id, b.product_id, 'ADJUSTMENT', -8, 2, CURRENT_DATE, a.id, 'Simulated stock use', a.created_by_id FROM a JOIN b ON b.id = a.batch_id
        )
        UPDATE stock_batches SET remaining_quantity = remaining_quantity - 8 WHERE batch_number = 'B-GRN-0003'`),
    );
    await login(page);
    await page.goto("/grn?q=PUR-GRN-0002");
    await expect(v(page.getByTestId("grn-row"))).toHaveCount(2);
    await v(page.getByTestId("grn-row")).first().getByRole("link").first().click();
    await expect(v(page.getByRole("button", { name: "Void GRN" }))).toHaveCount(0);
    await expect(v(page.getByText(/B-GRN-0003 has been delivered or adjusted since this GRN/))).toBeVisible();
  });

  test("search, supplier, status and date filters", async ({ page }) => {
    await login(page);
    const number = (await row<{ n: string }>("SELECT grn_number AS n FROM goods_received_notes WHERE id = $1", [grn2])).n;
    await page.goto("/grn");
    const rows = v(page.getByTestId("grn-row"));
    await expect(rows).toHaveCount(4);
    await v(page.getByRole("searchbox", { name: "Search GRNs" })).fill(number);
    await expect(rows).toHaveCount(1);
    await v(page.getByRole("searchbox", { name: "Search GRNs" })).fill("PUR-GRN-0001");
    await expect(rows).toHaveCount(2);
    await v(page.getByRole("searchbox", { name: "Search GRNs" })).fill("DN-7781"); // delivery note
    await expect(rows).toHaveCount(1);
    await v(page.getByRole("button", { name: "Clear filters" })).click();
    await expect(page).not.toHaveURL(/q=/);
    await v(page.getByLabel("Filter by status")).selectOption({ label: "Voided" });
    await expect(rows).toHaveCount(1);
    await v(page.getByRole("button", { name: "Clear filters" })).click();
    await v(page.getByLabel("Filter by supplier")).selectOption({ label: "ABC Traders" });
    await expect(v(page.getByText("No GRNs match your search"))).toBeVisible();
    await page.goto(`/grn?from=${FIXTURE_DATES.today}&to=${FIXTURE_DATES.today}`);
    await expect(rows).toHaveCount(4);
    await page.goto(`/grn?to=${FIXTURE_DATES.previous}`);
    await expect(v(page.getByText("No GRNs match your search"))).toBeVisible();
  });

  test("the printable GRN document (print layout and PDF)", async ({ page }) => {
    await login(page);
    await page.goto(`/grn/${grn2}`);
    await expect(v(page.getByTestId("grn-document"))).toBeVisible();
    await page.emulateMedia({ media: "print" });
    await expect(page.getByRole("complementary")).toBeHidden(); // no app chrome on paper
    await expect(page.getByRole("banner")).toBeHidden();
    await expect(v(page.getByRole("button", { name: "Print / PDF" }))).toHaveCount(0);
    const doc = v(page.getByTestId("grn-document"));
    for (const text of ["Goods Received Note", "Fresh Foods Ltd", "PUR-GRN-0001", "Tea", "තේ", "පරිප්පු", "Received by", "Supplier representative"]) {
      await expect(doc).toContainText(text);
    }
    await expect(doc).not.toContainText(/profit|selling price/i); // internal document: buying prices only

    const pdf = await page.pdf({ format: "A4", printBackground: true });
    expect(pdf.subarray(0, 4).toString()).toBe("%PDF");
    expect(pdf.length).toBeGreaterThan(10_000);
    if (process.env.E2E_SCREENSHOTS) {
      const { writeFileSync } = await import("node:fs");
      writeFileSync(`${process.env.E2E_SCREENSHOTS}/grn-document.pdf`, pdf);
      await page.screenshot({ path: `${process.env.E2E_SCREENSHOTS}/grn-print.png`, fullPage: true });
    }
  });

  test("GRN pages require login and fit on a phone", async ({ page }) => {
    await page.goto("/grn/new");
    await expect(page).toHaveURL(`/login?next=${encodeURIComponent("/grn/new")}`);
    await page.setViewportSize({ width: 390, height: 844 });
    await login(page);
    for (const path of ["/grn", "/grn/new", `/grn/new?purchase=${ids.p1}`, `/grn/${grn2}`]) {
      await page.goto(path);
      await expect(page.getByRole("main")).toBeVisible();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow, `${path} should not scroll sideways`).toBeLessThanOrEqual(0);
    }
  });
});
