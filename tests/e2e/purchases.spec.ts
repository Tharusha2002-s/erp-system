import type { Browser, Page } from "@playwright/test";
import { queryOne, withTestDb } from "./fixtures/db";
import { FIXTURE_DATES } from "./fixtures/dashboard-data";
import { OWNER, expect, fillLogin, login, pageHeading, test } from "./helpers";

/**
 * Stage 5: purchases. Runs after master-data.spec.ts. Uses the dashboard
 * fixture (ABC Traders, PUR-TEST-0001/0002, Soap/Rice/Biscuit) plus suppliers
 * created here. "Received" states are simulated in SQL until the GRN module
 * (Stage 6) exists.
 */

const REF = /^PUR-\d{4}-\d{6}$/;
const toast = (page: Page, text: string | RegExp) => page.locator("[data-sonner-toast]").filter({ hasText: text });
const v = <T extends { filter(o: { visible: boolean }): T }>(locator: T) => locator.filter({ visible: true });
let purchaseId = "";
let purchaseNumber = "";

async function supplierId(name: string): Promise<string> {
  return (await queryOne<{ id: string }>("SELECT id FROM suppliers WHERE name = $1", [name]))!.id;
}

async function addProduct(page: Page, search: string, option: RegExp) {
  const picker = v(page.getByRole("combobox", { name: "Search products to add" }));
  await picker.fill(search);
  await v(page.getByRole("option", { name: option })).click();
}

/** The quantity/price inputs of the line whose title contains `product`. */
function line(page: Page, product: string) {
  // Match the numbered title ("2. Rice"): a bare "Rice" would also match "Buying price".
  const item = v(page.getByTestId("purchase-line")).filter({ hasText: new RegExp(`\\d+\\. ${product}\\b`) });
  return {
    item,
    quantity: item.getByLabel(/^Quantity/),
    cost: item.getByLabel("Buying price / unit"),
    retail: item.getByLabel("Shop retail price"),
    total: item.getByTestId("line-total"),
  };
}

async function openPurchase(page: Page, id: string) {
  await page.goto(`/purchases/${id}`);
  await expect(v(page.getByRole("heading", { level: 2 })).first()).toBeVisible();
}

// Serial: tests build on each other's records and on one beforeAll fixture; after a
// failure the rest are reported as "did not run" instead of failing in confusing
// ways (and re-running the fixture inserts in a fresh worker).
test.describe.configure({ mode: "serial", timeout: 90_000 });

test.beforeAll(async () => {
  await withTestDb(async (client) => {
    // Idempotent: Playwright re-runs beforeAll in a fresh worker after a failure.
    await client.query("INSERT INTO suppliers (id, name, phone, updated_at) SELECT gen_random_uuid(), 'Lanka Wholesale', '011 222 3333', now() WHERE NOT EXISTS (SELECT 1 FROM suppliers WHERE name = 'Lanka Wholesale')");
    await client.query("INSERT INTO suppliers (id, name, is_active, updated_at) SELECT gen_random_uuid(), 'Old Supplier', false, now() WHERE NOT EXISTS (SELECT 1 FROM suppliers WHERE name = 'Old Supplier')");
  });
});

test.describe("purchase lifecycle", () => {
  test("create a draft with several products, exact totals and Sinhala search", async ({ page }) => {
    await login(page);
    await page.goto("/purchases/new");
    await expect(pageHeading(page, "Purchases")).toBeVisible();
    const supplier = v(page.getByRole("combobox", { name: "Supplier", exact: true }));
    await expect(supplier.getByRole("option", { name: "Old Supplier" })).toHaveCount(0); // inactive suppliers aren't offered
    await supplier.selectOption({ label: "Lanka Wholesale" });
    await v(page.getByLabel("Supplier invoice / reference")).fill("LW-1001");

    // English search; the last buying price (from the fixture) is suggested.
    await addProduct(page, "Soap", /^Soap/);
    const soap = line(page, "Soap");
    await expect(soap.cost).toHaveValue("208.3333");
    await soap.quantity.fill("24");
    await soap.retail.fill("230");
    await expect(soap.total).toHaveText("Rs. 5,000.00"); // 24 x 208.3333 = 4,999.9992

    // Sinhala search
    await addProduct(page, "සහල්", /^Rice/);
    const rice = line(page, "Rice");
    await rice.quantity.fill("1.25");
    await rice.cost.fill("480");
    await rice.retail.fill("520.50");
    await expect(rice.total).toHaveText("Rs. 600.00");
    await expect(v(page.getByTestId("grand-total"))).toHaveText("Rs. 5,600.00");

    await page.getByRole("button", { name: "Save draft" }).click();
    await expect(page).toHaveURL(/\/purchases\/[0-9a-f-]{36}\?|\/purchases\/[0-9a-f-]{36}$/);
    await expect(toast(page, "Purchase saved as a draft.")).toBeVisible();
    purchaseId = page.url().split("/purchases/")[1].split("?")[0];
    const heading = v(page.getByRole("heading", { level: 2 })).first();
    purchaseNumber = (await heading.textContent())!.trim();
    expect(purchaseNumber).toMatch(REF);
    await expect(v(page.getByTestId("purchase-total"))).toHaveText("Rs. 5,600.00");
    await expect(v(page.getByTestId("purchase-outstanding"))).toHaveText("Not payable (draft)");

    const row = await queryOne<Record<string, string>>(
      `SELECT p.status, p.total_amount::text AS total, p.supplier_invoice_ref AS ref,
              (SELECT count(*) FROM purchase_lines l WHERE l.purchase_id = p.id)::text AS lines,
              (SELECT count(*) FROM stock_batches b JOIN purchase_lines l ON l.id = b.purchase_line_id WHERE l.purchase_id = p.id)::text AS batches,
              (SELECT string_agg(l.line_total::text, ',' ORDER BY l.line_no) FROM purchase_lines l WHERE l.purchase_id = p.id) AS totals
       FROM purchases p WHERE p.id = $1`,
      [purchaseId],
    );
    expect(row).toEqual({ status: "DRAFT", total: "5600.00", ref: "LW-1001", lines: "2", batches: "0", totals: "5000.00,600.00" });
  });

  test("server-side validation rejects bad quantities, prices and missing data", async ({ page }) => {
    await login(page);
    const before = await queryOne<{ n: string }>("SELECT count(*)::text AS n FROM purchases");
    await page.goto("/purchases/new");
    await page.getByRole("button", { name: "Place order" }).click();
    await expect(v(page.getByText("Choose a supplier."))).toBeVisible();
    await expect(v(page.getByText("Add at least one product."))).toBeVisible();

    await v(page.getByRole("combobox", { name: "Supplier", exact: true })).selectOption({ label: "Lanka Wholesale" });
    await addProduct(page, "BISC001", /^Biscuit/);
    const biscuit = line(page, "Biscuit");
    await biscuit.quantity.fill("0");
    await biscuit.cost.fill("-5");
    await biscuit.retail.fill("abc");
    await page.getByRole("button", { name: "Place order" }).click();
    await expect(v(page.getByText("Quantity must be more than 0."))).toBeVisible();
    await expect(v(page.getByText("Enter a buying price of 0 or more (up to 4 decimals)."))).toBeVisible();
    await expect(v(page.getByText("Enter a shop retail price of 0 or more (up to 2 decimals), or leave it empty."))).toBeVisible();

    await biscuit.quantity.fill("1.5"); // Piece: whole numbers only
    await biscuit.cost.fill("40");
    await biscuit.retail.fill("55");
    await v(page.getByRole("radio", { name: /^Partially paid/ })).check();
    await v(page.getByLabel("Amount paid now")).fill("100");
    await page.getByRole("button", { name: "Place order" }).click();
    await expect(v(page.getByText("This unit only allows whole numbers."))).toBeVisible();
    await biscuit.quantity.fill("2"); // total 80.00 < paid 100
    await page.getByRole("button", { name: "Place order" }).click();
    await expect(v(page.getByText("The amount paid can't be more than the purchase total."))).toBeVisible();

    expect(await queryOne<{ n: string }>("SELECT count(*)::text AS n FROM purchases")).toEqual(before); // nothing saved
  });

  test("edit a draft: remove and add lines", async ({ page }) => {
    await login(page);
    await openPurchase(page, purchaseId);
    await page.getByRole("link", { name: "Edit" }).click();
    await expect(v(page.getByRole("heading", { name: `Edit ${purchaseNumber}` }))).toBeVisible();
    await v(page.getByRole("button", { name: "Remove Rice" })).click();
    await addProduct(page, "Biscuit", /^Biscuit/);
    const biscuit = line(page, "Biscuit");
    await biscuit.quantity.fill("10");
    await biscuit.cost.fill("45.5");
    await biscuit.retail.fill("60");
    await expect(v(page.getByTestId("grand-total"))).toHaveText("Rs. 5,455.00");
    await page.getByRole("button", { name: "Save draft" }).click();
    await expect(toast(page, "Purchase saved.")).toBeVisible();
    await expect(v(page.getByTestId("purchase-total"))).toHaveText("Rs. 5,455.00");
    await expect(v(page.getByTestId("purchase-detail-lines"))).not.toContainText("Rice");
  });

  test("place the order with a partial payment: batches created, stock unchanged", async ({ page }) => {
    await login(page);
    await openPurchase(page, purchaseId);
    await page.getByRole("button", { name: "Place order" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("radio", { name: /^Partially paid/ }).check();
    await dialog.getByLabel("Amount paid now").fill("2000");
    await dialog.getByRole("button", { name: "Place order" }).click();
    await expect(toast(page, "Order placed.")).toBeVisible();
    await expect(v(page.getByText("Ordered")).first()).toBeVisible();
    await expect(v(page.getByTestId("purchase-paid"))).toHaveText("Rs. 2,000.00");
    await expect(v(page.getByTestId("purchase-outstanding"))).toHaveText("Rs. 3,455.00");
    await expect(v(page.getByTestId("purchase-payments"))).toContainText(/SP-\d{4}-\d{6}/);

    const db = await queryOne<Record<string, string>>(
      `SELECT p.status, p.payment_status, p.paid_amount::text AS paid,
              (SELECT string_agg(b.status::text || ':' || b.remaining_quantity::text, ',') FROM stock_batches b JOIN purchase_lines l ON l.id = b.purchase_line_id WHERE l.purchase_id = p.id) AS batches,
              (SELECT count(*) FROM supplier_payment_allocations a WHERE a.purchase_id = p.id)::text AS allocations,
              (SELECT string_agg(c.direction::text || ':' || c.amount::text, ',') FROM cashbook_entries c JOIN supplier_payment_allocations a ON a.supplier_payment_id = c.supplier_payment_id WHERE a.purchase_id = p.id) AS cash
       FROM purchases p WHERE p.id = $1`,
      [purchaseId],
    );
    expect(db).toEqual({
      status: "ORDERED",
      payment_status: "PARTIALLY_PAID",
      paid: "2000.00",
      batches: "PENDING_RECEIPT:0.000,PENDING_RECEIPT:0.000",
      allocations: "1",
      cash: "OUT:2000.00",
    });

    // Placing an order must not add stock (stock is added by GRNs, Stage 6).
    await page.goto("/products?q=SOAP001");
    await page.getByRole("link", { name: "Soap", exact: true }).click();
    await expect(v(page.getByTestId("product-available"))).toHaveText("10 pcs");
    await page.goto("/dashboard");
    await expect(v(page.getByTestId("kpi-stock-value-value"))).toHaveText("Rs. 3,583.33");
    await expect(v(page.getByTestId("kpi-payables-value"))).toHaveText("Rs. 7,955.00"); // 4,500 + 3,455
  });

  test("purchase lines keep the product names and prices they were saved with", async ({ page }) => {
    await withTestDb((client) => client.query("UPDATE products SET product_name_en = 'Biscuit Premium', updated_at = now() WHERE sku = 'BISC001'"));
    await login(page);
    await openPurchase(page, purchaseId);
    const lines = v(page.getByTestId("purchase-detail-lines"));
    await expect(lines).toContainText("Biscuit");
    await expect(lines).not.toContainText("Biscuit Premium");
    await expect(lines).toContainText("45.50");
    await withTestDb((client) => client.query("UPDATE products SET product_name_en = 'Biscuit', updated_at = now() WHERE sku = 'BISC001'"));
  });

  test("editing an ordered purchase: total can't drop below what's paid; batches are rebuilt", async ({ page }) => {
    await login(page);
    const batchesBefore = await queryOne<{ numbers: string }>(
      "SELECT string_agg(b.batch_number, ',' ORDER BY b.batch_number) AS numbers FROM stock_batches b JOIN purchase_lines l ON l.id = b.purchase_line_id WHERE l.purchase_id = $1",
      [purchaseId],
    );
    await page.goto(`/purchases/${purchaseId}/edit`);
    await expect(v(page.getByText(/This order is already placed/))).toBeVisible();
    await line(page, "Soap").quantity.fill("1"); // 208.33 + 455 = 663.33 < 2,000 paid
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(v(page.getByText(/is less than the amount already paid/))).toBeVisible();

    await line(page, "Soap").quantity.fill("20"); // 4,166.67 + 455 = 4,621.67
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(toast(page, "Purchase saved.")).toBeVisible();
    await expect(v(page.getByTestId("purchase-total"))).toHaveText("Rs. 4,621.67");
    await expect(v(page.getByTestId("purchase-outstanding"))).toHaveText("Rs. 2,621.67");
    const after = await queryOne<{ numbers: string; status: string }>(
      `SELECT string_agg(b.batch_number, ',' ORDER BY b.batch_number) AS numbers, min(p.status::text) AS status
       FROM stock_batches b JOIN purchase_lines l ON l.id = b.purchase_line_id JOIN purchases p ON p.id = l.purchase_id WHERE p.id = $1`,
      [purchaseId],
    );
    expect(after!.status).toBe("ORDERED");
    expect(after!.numbers.split(",")).toHaveLength(2);
    expect(after!.numbers).not.toBe(batchesBefore!.numbers);
  });

  test("received purchases are locked; received can never exceed ordered", async ({ page }) => {
    // Simulate a partial GRN on the fixture purchase PUR-TEST-0002 (Rice, 10 kg ordered).
    await withTestDb((client) =>
      client.query(
        "UPDATE purchase_lines SET received_quantity = 6 WHERE purchase_id = (SELECT id FROM purchases WHERE purchase_number = 'PUR-TEST-0002'); UPDATE purchases SET status = 'PARTIALLY_RECEIVED' WHERE purchase_number = 'PUR-TEST-0002';",
      ),
    );
    await expect(
      withTestDb((client) =>
        client.query("UPDATE purchase_lines SET received_quantity = 10.001 WHERE purchase_id = (SELECT id FROM purchases WHERE purchase_number = 'PUR-TEST-0002')"),
      ),
    ).rejects.toThrow(/purchase_lines_receipt_range/);

    await login(page);
    await page.goto("/purchases?q=PUR-TEST-0002");
    const row = v(page.getByTestId("purchase-row"));
    await expect(row).toContainText("Partially received");
    await expect(row).toContainText("6 / 10");
    await row.getByRole("link", { name: "PUR-TEST-0002", exact: true }).click();
    await expect(v(page.getByRole("button", { name: "Cancel purchase" }))).toHaveCount(0);
    await expect(v(page.getByText(/Void its GRNs first/))).toBeVisible();

    // Only notes and the supplier reference can still change.
    await page.getByRole("link", { name: "Edit" }).click();
    await expect(v(page.getByText(/You can still update the supplier reference and notes/))).toBeVisible();
    await expect(v(page.getByRole("combobox", { name: "Search products to add" }))).toHaveCount(0);
    await v(page.getByLabel("Notes")).fill("Remaining 4 kg due next week");
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(v(page.getByText("Remaining 4 kg due next week"))).toBeVisible();
  });

  test("cancel an ordered purchase: payment voided and reversed, no longer payable", async ({ page }) => {
    await login(page);
    await openPurchase(page, purchaseId);
    await page.getByRole("button", { name: "Cancel purchase" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "Cancel purchase" }).click();
    await expect(dialog.getByText("Enter a reason for cancelling (at least 3 characters).")).toBeVisible();
    await dialog.getByLabel("Reason").fill("Supplier can't deliver");
    await dialog.getByRole("button", { name: "Cancel purchase" }).click();
    await expect(toast(page, /Purchase cancelled\. Payment SP-/)).toBeVisible();
    await expect(v(page.getByTestId("cancellation"))).toContainText("Supplier can't deliver");
    await expect(v(page.getByRole("link", { name: "Edit" }))).toHaveCount(0);

    const db = await queryOne<Record<string, string>>(
      `SELECT p.status, p.paid_amount::text AS paid,
              (SELECT string_agg(DISTINCT b.status::text, ',') FROM stock_batches b JOIN purchase_lines l ON l.id = b.purchase_line_id WHERE l.purchase_id = p.id) AS batches,
              (SELECT string_agg(sp.status::text, ',') FROM supplier_payments sp JOIN supplier_payment_allocations a ON a.supplier_payment_id = sp.id WHERE a.purchase_id = p.id) AS payments,
              (SELECT count(*) FROM cashbook_entries r WHERE r.entry_type = 'REVERSAL' AND r.direction = 'IN' AND r.amount = 2000)::text AS reversals
       FROM purchases p WHERE p.id = $1`,
      [purchaseId],
    );
    expect(db).toEqual({ status: "CANCELLED", paid: "0.00", batches: "VOIDED", payments: "VOIDED", reversals: "1" });
    await page.goto("/dashboard");
    await expect(v(page.getByTestId("kpi-payables-value"))).toHaveText("Rs. 4,500.00");
  });
});

test.describe("free-issue goods", () => {
  test("an all-free order (total Rs. 0) can be placed and is already settled", async ({ page }) => {
    await login(page);
    await page.goto("/purchases/new");
    await v(page.getByRole("combobox", { name: "Supplier", exact: true })).selectOption({ label: "Lanka Wholesale" });
    await addProduct(page, "BISC001", /^Biscuit/);
    const biscuit = line(page, "Biscuit");
    await biscuit.quantity.fill("6");
    await biscuit.cost.fill("0");
    await biscuit.retail.fill("60");
    await expect(v(page.getByTestId("grand-total"))).toHaveText("Rs. 0.00");
    await page.getByRole("button", { name: "Place order" }).click();
    await expect(toast(page, "Order placed.")).toBeVisible();
    const id = page.url().split("/purchases/")[1].split("?")[0];
    const row = await queryOne<Record<string, string>>("SELECT status, payment_status, total_amount::text AS total FROM purchases WHERE id = $1", [id]);
    expect(row).toEqual({ status: "ORDERED", payment_status: "PAID", total: "0.00" });

    await page.getByRole("button", { name: "Cancel purchase" }).click();
    await page.getByRole("dialog").getByLabel("Reason").fill("Free stock not needed");
    await page.getByRole("dialog").getByRole("button", { name: "Cancel purchase" }).click();
    await expect(toast(page, "Purchase cancelled.")).toBeVisible();
  });
});

test.describe("finding purchases", () => {
  test("search, supplier, status and date filters", async ({ page }) => {
    await login(page);
    await page.goto("/purchases");
    const rows = v(page.getByTestId("purchase-row"));
    await v(page.getByRole("searchbox", { name: "Search purchases" })).fill(purchaseNumber);
    await expect(rows).toHaveCount(1);
    await v(page.getByRole("searchbox", { name: "Search purchases" })).fill("LW-1001"); // supplier bill
    await expect(page).toHaveURL(/q=LW-1001/);
    await expect(rows).toHaveCount(1);
    // Type, then clear before the search applies: the typed search must not come back.
    await v(page.getByRole("searchbox", { name: "Search purchases" })).fill("PUR-");
    await v(page.getByRole("button", { name: "Clear filters" })).click();
    await expect(page).not.toHaveURL(/q=/);

    await v(page.getByLabel("Filter by supplier")).selectOption({ label: "ABC Traders" });
    await expect(rows).toHaveCount(2);
    await v(page.getByLabel("Filter by status")).selectOption({ label: "Received" });
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText("PUR-TEST-0001");
    await v(page.getByRole("button", { name: "Clear filters" })).click();

    await v(page.getByLabel("Filter by status")).selectOption({ label: "Cancelled" });
    await expect(page).toHaveURL(/status=CANCELLED/);
    await expect(rows.filter({ hasText: purchaseNumber })).toHaveCount(1);
    await expect(rows.filter({ hasNotText: "Cancelled" })).toHaveCount(0);
    await v(page.getByRole("button", { name: "Clear filters" })).click();

    const { today, previous } = FIXTURE_DATES;
    await page.goto(`/purchases?to=${previous}`);
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText("PUR-TEST-0001");
    await page.goto(`/purchases?from=${today}&to=${today}`);
    await expect(rows.filter({ hasText: "PUR-TEST-0001" })).toHaveCount(0);
    await expect(rows.filter({ hasText: purchaseNumber })).toHaveCount(1);
  });

  test("pagination", async ({ page }) => {
    await withTestDb(async (client) => {
      const owner = (await client.query<{ id: string }>("SELECT id FROM users LIMIT 1")).rows[0].id;
      const supplier = (await client.query<{ id: string }>("INSERT INTO suppliers (id, name, updated_at) VALUES (gen_random_uuid(), 'Bulk Supplier', now()) RETURNING id")).rows[0].id;
      for (let n = 1; n <= 25; n++) {
        await client.query(
          "INSERT INTO purchases (id, purchase_number, supplier_id, purchase_date, total_amount, payment_status, created_by_id, updated_at) VALUES (gen_random_uuid(), $1, $2, CURRENT_DATE, 0, 'PAID', $3, now())",
          [`PUR-BULK-${String(n).padStart(4, "0")}`, supplier, owner],
        );
      }
    });
    await login(page);
    await page.goto("/purchases?q=PUR-BULK&sort=reference&dir=asc");
    await expect(v(page.getByTestId("list-range"))).toHaveText("Showing 1–20 of 25 purchases");
    await expect(v(page.getByTestId("purchase-row")).first()).toContainText("PUR-BULK-0001");
    await v(page.getByRole("link", { name: "Next" })).click();
    await expect(v(page.getByTestId("list-range"))).toHaveText("Showing 21–25 of 25 purchases");
  });
});

test.describe("references and integration", () => {
  test("references are unique even when two purchases are saved at the same moment", async ({ browser }) => {
    const draft = async (b: Browser) => {
      const context = await b.newContext();
      const page = await context.newPage();
      await page.goto("/login");
      await fillLogin(page, OWNER.email, OWNER.password);
      await expect(page).toHaveURL(/\/dashboard$/);
      await page.goto("/purchases/new");
      await v(page.getByRole("combobox", { name: "Supplier", exact: true })).selectOption({ label: "Lanka Wholesale" });
      await addProduct(page, "BISC001", /^Biscuit/);
      const biscuit = line(page, "Biscuit");
      await biscuit.quantity.fill("1");
      await biscuit.cost.fill("40");
      await biscuit.retail.fill("50");
      return { page, context };
    };
    const [a, b] = await Promise.all([draft(browser), draft(browser)]);
    await Promise.all([a.page.getByRole("button", { name: "Save draft" }).click(), b.page.getByRole("button", { name: "Save draft" }).click()]);
    await Promise.all([expect(a.page).toHaveURL(/\/purchases\/[0-9a-f-]{36}/), expect(b.page).toHaveURL(/\/purchases\/[0-9a-f-]{36}/)]);
    const [refA, refB] = await Promise.all([
      v(a.page.getByRole("heading", { level: 2 })).first().textContent(),
      v(b.page.getByRole("heading", { level: 2 })).first().textContent(),
    ]);
    expect(refA).toMatch(REF);
    expect(refB).toMatch(REF);
    expect(refA).not.toBe(refB);
    await Promise.all([a.context.close(), b.context.close()]);

    // The database itself refuses a duplicate reference.
    await expect(
      withTestDb((client) =>
        client.query(
          "INSERT INTO purchases (id, purchase_number, supplier_id, purchase_date, total_amount, payment_status, created_by_id, updated_at) SELECT gen_random_uuid(), purchase_number, supplier_id, purchase_date, 0, 'PAID', created_by_id, now() FROM purchases WHERE purchase_number = $1",
          [refA!.trim()],
        ),
      ),
    ).rejects.toThrow(/purchases_purchase_number_key/);
  });

  test("supplier pages show purchase history and start new purchases", async ({ page }) => {
    await login(page);
    await page.goto(`/suppliers/${await supplierId("Lanka Wholesale")}`);
    const history = v(page.getByTestId("supplier-purchases"));
    await expect(history).toContainText(purchaseNumber);
    await expect(history).toContainText("Cancelled");
    await v(page.getByRole("link", { name: "View all purchases" })).click();
    await expect(page).toHaveURL(/\/purchases\?supplier=/);
    await expect(v(page.getByLabel("Filter by supplier"))).toHaveValue(await supplierId("Lanka Wholesale"));

    await page.goto(`/suppliers/${await supplierId("Lanka Wholesale")}`);
    // The supplier page's own link (the sidebar's Purchasing group has a plain "New purchase" too).
    await expect(history).toContainText(purchaseNumber);
    await v(page.getByRole("main").getByRole("link", { name: "New purchase" })).click();
    await expect(page).toHaveURL(/\/purchases\/new\?supplier=/);
    await expect(v(page.getByRole("combobox", { name: "Supplier", exact: true }))).toHaveValue(await supplierId("Lanka Wholesale"));
  });

  test("purchase pages require login and fit on a phone", async ({ page }) => {
    await page.goto("/purchases/new");
    await expect(page).toHaveURL(`/login?next=${encodeURIComponent("/purchases/new")}`);

    await page.setViewportSize({ width: 390, height: 844 });
    await login(page);
    for (const path of ["/purchases", "/purchases/new", `/purchases/${purchaseId}`]) {
      await page.goto(path);
      await expect(page.getByRole("main")).toBeVisible();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow, `${path} should not scroll sideways`).toBeLessThanOrEqual(0);
    }
  });
});

// Opt-in visual review: E2E_SCREENSHOTS=<folder> npm run test:e2e
test.describe("visual review", () => {
  test.skip(!process.env.E2E_SCREENSHOTS, "set E2E_SCREENSHOTS to capture screenshots");

  test("capture purchase pages", async ({ page }) => {
    const dir = process.env.E2E_SCREENSHOTS!;
    const shot = async (name: string) => {
      await page.waitForLoadState("networkidle");
      await expect(page.locator('[aria-busy="true"]').filter({ visible: true })).toHaveCount(0);
      await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true });
    };
    await login(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/purchases");
    await shot("purchases-list");
    await page.goto("/purchases/new");
    await v(page.getByRole("combobox", { name: "Supplier", exact: true })).selectOption({ label: "Lanka Wholesale" });
    await addProduct(page, "Soap", /^Soap/);
    await line(page, "Soap").quantity.fill("24");
    await line(page, "Soap").retail.fill("200");
    await addProduct(page, "Rice", /^Rice/);
    await line(page, "Rice").quantity.fill("12.5");
    await shot("purchase-new");
    await page.goto(`/purchases/${purchaseId}`);
    await shot("purchase-detail-cancelled");
    await page.goto("/purchases?q=PUR-TEST-0001");
    await v(page.getByTestId("purchase-row")).getByRole("link", { name: "PUR-TEST-0001", exact: true }).click();
    await shot("purchase-detail-received");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/purchases/new");
    await shot("mobile-purchase-new");
  });
});
