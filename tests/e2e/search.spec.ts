import type { Page } from "@playwright/test";
import { THEME_KEY } from "../../lib/theme";
import { calendarDateIn } from "../../lib/time";
import { withTestDb } from "./fixtures/db";
import { expect, login, pageHeading, test } from "./helpers";

/**
 * Global search and the theme switch in the header (T128).
 *
 * Fixtures: one record of every searchable kind, all named "Zephyr" / "ZEP"
 * so no other spec's data can match, written consistently (stock = movements,
 * paid = allocations, one cashbook entry per payment and expense) and dated
 * 400 days back so no later spec's "this month" totals change. Read-only
 * otherwise: the tests only search and navigate.
 */

const ids: Record<string, string> = {};
const TODAY = calendarDateIn("Asia/Colombo");
const addDays = (day: string, n: number) => {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
};
const D = addDays(TODAY, -400);

test.describe.configure({ mode: "serial", timeout: 120_000 });

test.beforeAll(async () => {
  await withTestDb(async (client) => {
    const one = async (sql: string, params: unknown[] = []) => (await client.query<{ id: string }>(sql, params)).rows[0].id;
    const owner = await one("SELECT id FROM users LIMIT 1");
    const pcs = await one("SELECT id FROM units WHERE symbol = 'pcs'");

    ids.category = await one("INSERT INTO categories (id, name, updated_at) VALUES (gen_random_uuid(), 'Zephyr Grains', now()) RETURNING id");
    ids.expenseCategory = await one("INSERT INTO expense_categories (id, name, updated_at) VALUES (gen_random_uuid(), 'Zephyr Utilities', now()) RETURNING id");
    ids.supplier = await one(
      "INSERT INTO suppliers (id, name, contact_person, phone, updated_at) VALUES (gen_random_uuid(), 'Zephyr Wholesale', 'Ruwan Perera', '077 865 4321', now()) RETURNING id",
    );
    ids.product = await one(
      "INSERT INTO products (id, product_name_en, product_name_si, sku, unit_id, category_id, updated_at) VALUES (gen_random_uuid(), 'Zephyr Basmati Rice', 'සෙෆිර් බාස්මති සහල්', 'ZEP-BAS', $1, $2, now()) RETURNING id",
      [pcs, ids.category],
    );
    ids.oldProduct = await one(
      "INSERT INTO products (id, product_name_en, sku, unit_id, is_active, updated_at) VALUES (gen_random_uuid(), 'Zephyr Old Flour', 'ZEP-OLD', $1, false, now()) RETURNING id",
      [pcs],
    );
    ids.shop = await one(
      "INSERT INTO shops (id, name, owner_name, phone, address, city, updated_at) VALUES (gen_random_uuid(), 'Zephyr Corner Shop', 'Nimal Silva', '071-765 4321', '12 Lotus Lane', 'Kandy', now()) RETURNING id",
    );

    // Bought 10 @ 100 and received in full; 4 delivered, 1 damaged: 5 left.
    ids.purchase = await one(
      "INSERT INTO purchases (id, purchase_number, supplier_id, purchase_date, supplier_invoice_ref, total_amount, paid_amount, status, payment_status, created_by_id, updated_at) VALUES (gen_random_uuid(), 'PUR-ZEP-0001', $1, $2, 'ZW-77810', 1000, 1000, 'RECEIVED', 'PAID', $3, now()) RETURNING id",
      [ids.supplier, D, owner],
    );
    const purchaseLine = await one(
      "INSERT INTO purchase_lines (id, purchase_id, line_no, product_id, quantity, received_quantity, unit_cost, recommended_unit_price, line_total, product_name_en_snapshot, unit_name_snapshot) VALUES (gen_random_uuid(), $1, 1, $2, 10, 10, 100, 0, 1000, 'Zephyr Basmati Rice', 'pcs') RETURNING id",
      [ids.purchase, ids.product],
    );
    ids.batch = await one(
      "INSERT INTO stock_batches (id, batch_number, purchase_line_id, product_id, supplier_id, unit_cost, recommended_unit_price, initial_quantity, remaining_quantity, status, first_received_at, updated_at) VALUES (gen_random_uuid(), 'B-ZEP-001', $1, $2, $3, 100, 0, 10, 5, 'ACTIVE', $4, now()) RETURNING id",
      [purchaseLine, ids.product, ids.supplier, `${D}T10:00:00+05:30`],
    );
    ids.grn = await one(
      "INSERT INTO goods_received_notes (id, grn_number, purchase_id, supplier_id, received_at, received_by_id, status, delivery_reference, confirmed_at, updated_at) VALUES (gen_random_uuid(), 'GRN-ZEP-0001', $1, $2, $3, $4, 'CONFIRMED', 'DN-ZEP-5512', $3, now()) RETURNING id",
      [ids.purchase, ids.supplier, `${D}T10:00:00+05:30`, owner],
    );
    const grnLine = await one(
      "INSERT INTO grn_lines (id, grn_id, line_no, purchase_line_id, batch_id, product_id, product_name_en_snapshot, unit_name_snapshot, quantity_expected, quantity_received, quantity_accepted, unit_cost, accepted_value) VALUES (gen_random_uuid(), $1, 1, $2, $3, $4, 'Zephyr Basmati Rice', 'pcs', 10, 10, 10, 100, 1000) RETURNING id",
      [ids.grn, purchaseLine, ids.batch, ids.product],
    );
    const move = (type: string, change: number, after: number, column: string, source: string) =>
      client.query(
        `INSERT INTO stock_movements (id, batch_id, product_id, movement_type, quantity_change, balance_after, movement_date, ${column}, created_by_id) VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6, $7, $8)`,
        [ids.batch, ids.product, type, change, after, D, source, owner],
      );
    await move("GRN_RECEIPT", 10, 10, "grn_line_id", grnLine);

    // Invoice: 4 @ 150 (cost 100, shop price 180), paid in full by RCT-ZEP-0001.
    ids.invoice = await one(
      "INSERT INTO deliveries (id, invoice_number, shop_id, delivery_date, shop_name_snapshot, total_amount, shop_potential_profit, cogs_amount, paid_amount, payment_status, created_by_id, updated_at) VALUES (gen_random_uuid(), 'INV-ZEP-0001', $1, $2, 'Zephyr Corner Shop', 600, 120, 400, 600, 'PAID', $3, now()) RETURNING id",
      [ids.shop, D, owner],
    );
    const deliveryLine = await one(
      "INSERT INTO delivery_lines (id, delivery_id, line_no, product_id, batch_id, quantity, product_name_en_snapshot, product_name_si_snapshot, invoice_display_name_snapshot, unit_name_snapshot, unit_cost_snapshot, recommended_unit_price_snapshot, distributor_unit_price, shop_retail_unit_price, line_total, line_cost, shop_potential_profit) VALUES (gen_random_uuid(), $1, 1, $2, $3, 4, 'Zephyr Basmati Rice', 'සෙෆිර් බාස්මති සහල්', 'සෙෆිර් බාස්මති සහල්', 'pcs', 100, 0, 150, 180, 600, 400, 120) RETURNING id",
      [ids.invoice, ids.product, ids.batch],
    );
    await move("DELIVERY_OUT", -4, 6, "delivery_line_id", deliveryLine);
    ids.stockAdjustment = await one(
      "INSERT INTO stock_adjustments (id, adjustment_number, batch_id, adjustment_date, quantity_change, reason, reason_note, created_by_id) VALUES (gen_random_uuid(), 'SADJ-ZEP-0001', $1, $2, -1, 'DAMAGED', 'Torn bag', $3) RETURNING id",
      [ids.batch, D, owner],
    );
    await move("ADJUSTMENT", -1, 5, "stock_adjustment_id", ids.stockAdjustment);

    ids.shopPayment = await one(
      "INSERT INTO customer_payments (id, receipt_number, shop_id, payment_date, amount, method, reference, created_by_id) VALUES (gen_random_uuid(), 'RCT-ZEP-0001', $1, $2, 600, 'CHEQUE', 'CHQ 884512', $3) RETURNING id",
      [ids.shop, D, owner],
    );
    await client.query("INSERT INTO customer_payment_allocations (id, payment_id, delivery_id, amount) VALUES (gen_random_uuid(), $1, $2, 600)", [ids.shopPayment, ids.invoice]);
    await client.query(
      "INSERT INTO cashbook_entries (id, entry_date, direction, entry_type, amount, method, description, customer_payment_id, created_by_id) VALUES (gen_random_uuid(), $1, 'IN', 'CUSTOMER_PAYMENT', 600, 'CHEQUE', 'RCT-ZEP-0001', $2, $3)",
      [D, ids.shopPayment, owner],
    );
    ids.supplierPayment = await one(
      "INSERT INTO supplier_payments (id, payment_number, supplier_id, payment_date, amount, method, reference, created_by_id) VALUES (gen_random_uuid(), 'SPY-ZEP-0001', $1, $2, 1000, 'BANK_TRANSFER', 'TT 99321', $3) RETURNING id",
      [ids.supplier, D, owner],
    );
    await client.query("INSERT INTO supplier_payment_allocations (id, supplier_payment_id, purchase_id, amount) VALUES (gen_random_uuid(), $1, $2, 1000)", [ids.supplierPayment, ids.purchase]);
    await client.query(
      "INSERT INTO cashbook_entries (id, entry_date, direction, entry_type, amount, method, description, supplier_payment_id, created_by_id) VALUES (gen_random_uuid(), $1, 'OUT', 'SUPPLIER_PAYMENT', 1000, 'BANK_TRANSFER', 'SPY-ZEP-0001', $2, $3)",
      [D, ids.supplierPayment, owner],
    );
    ids.balanceAdjustment = await one(
      "INSERT INTO shop_balance_adjustments (id, adjustment_number, shop_id, shop_name_snapshot, adjustment_date, direction, type, amount, balance_before, balance_after, reason, created_by_id, updated_at) VALUES (gen_random_uuid(), 'BADJ-ZEP-0001', $1, 'Zephyr Corner Shop', $2, 'INCREASE', 'CORRECTION', 100, 0, 100, 'Missed crate charge', $3, now()) RETURNING id",
      [ids.shop, D, owner],
    );
    ids.expense = await one(
      "INSERT INTO expenses (id, expense_number, category_id, expense_date, amount, method, payee, description, created_by_id) VALUES (gen_random_uuid(), 'EXP-ZEP-0001', $1, $2, 250, 'CASH', 'Lanka Fuel Mart', 'Zephyr generator fuel', $3) RETURNING id",
      [ids.expenseCategory, D, owner],
    );
    await client.query(
      "INSERT INTO cashbook_entries (id, entry_date, direction, entry_type, amount, method, description, expense_id, created_by_id) VALUES (gen_random_uuid(), $1, 'OUT', 'EXPENSE', 250, 'CASH', 'Zephyr generator fuel', $2, $3)",
      [D, ids.expense, owner],
    );
  });
});

const box = (page: Page) => page.getByTestId("global-search-input");
const results = (page: Page) => page.getByTestId("search-results");
const group = (page: Page, key: string) => page.getByTestId(`search-group-${key}`);
const option = (page: Page, key: string, name: string | RegExp) => group(page, key).getByRole("option", { name });
const toggle = (page: Page) => page.getByTestId("theme-toggle");
const esc = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Types `words`, waits for the result in `key`, opens it and checks where it went. */
async function open(page: Page, words: string, key: string, name: string | RegExp, url: string) {
  await box(page).fill(words);
  const found = option(page, key, name);
  await expect(found).toBeVisible();
  await found.click();
  await expect(page).toHaveURL(new RegExp(`${esc(url)}$`));
}

/** Hovers the theme switch until its tooltip shows (a first hover can land before the page is interactive). */
async function expectTooltip(page: Page, name: string) {
  await expect(async () => {
    await page.mouse.move(0, 0);
    await toggle(page).hover();
    await expect(page.getByRole("tooltip", { name })).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 15_000 });
}

async function shot(page: Page, name: string) {
  if (process.env.E2E_SCREENSHOTS) await page.screenshot({ path: `${process.env.E2E_SCREENSHOTS}/search-${name}.png` });
}

test.describe("desktop header", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("search box and theme switch sit in the header; the switch is right beside the account menu; layout unchanged", async ({ page }) => {
    await login(page);
    const header = page.getByRole("banner");
    expect((await header.boundingBox())!.height).toBe(56); // h-14, as before
    await expect(pageHeading(page, "Dashboard")).toBeVisible();
    await expect(page.getByRole("complementary")).toBeVisible(); // sidebar
    await expect(box(page)).toHaveAttribute("placeholder", "Search anything...");

    const account = header.getByRole("button", { name: "Account menu" });
    // The account button streams in after the header (behind its own Suspense): measure once it is there.
    await expect(account).toBeVisible();
    const sw = (await toggle(page).boundingBox())!;
    const acc = (await account.boundingBox())!;
    expect(sw.x + sw.width).toBeLessThanOrEqual(acc.x);
    expect(acc.x - (sw.x + sw.width)).toBeLessThan(16); // immediately to its left
    expect(Math.abs(sw.y + sw.height / 2 - (acc.y + acc.height / 2))).toBeLessThan(2); // same line
    expect(await toggle(page).evaluate((el) => el.nextElementSibling?.getAttribute("aria-label"))).toBe("Account menu");
    const search = (await box(page).boundingBox())!;
    expect(search.x + search.width).toBeLessThanOrEqual(sw.x);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    // The account menu is unchanged.
    await account.click();
    await expect(page.getByTestId("account-email")).toBeVisible();
    await expect(page.getByRole("menuitemradio", { name: "Light" })).toHaveAttribute("aria-checked", "true");
    await page.keyboard.press("Escape");
    await shot(page, "header");
  });

  test("theme switch: one click toggles, its icon and tooltip say what it will do, and the choice is remembered", async ({ page }) => {
    await login(page);
    const html = page.locator("html");
    await expect(html).not.toHaveClass(/\bdark\b/);
    await expect(toggle(page)).toHaveAttribute("aria-label", "Switch to Dark Mode");
    await expect(toggle(page).locator("svg.lucide-moon")).toBeVisible();
    await expect(toggle(page).locator("svg.lucide-sun")).toBeHidden();
    await expectTooltip(page, "Switch to Dark Mode");

    await toggle(page).click();
    await expect(html).toHaveClass(/\bdark\b/);
    await expect(toggle(page)).toHaveAttribute("aria-label", "Switch to Light Mode");
    await expect(toggle(page).locator("svg.lucide-sun")).toBeVisible();
    await expect(toggle(page).locator("svg.lucide-moon")).toBeHidden();
    await expectTooltip(page, "Switch to Light Mode");
    expect(await page.evaluate((key) => localStorage.getItem(key), THEME_KEY)).toBe("dark");
    await expect(html).not.toHaveClass(/theme-transition/); // the colour easing is for the switch only
    await shot(page, "dark");

    // Remembered after a reload, and the account menu agrees.
    await page.reload();
    await expect(html).toHaveClass(/\bdark\b/);
    await expect(toggle(page)).toHaveAttribute("aria-label", "Switch to Light Mode");
    await page.getByRole("button", { name: "Account menu" }).click();
    await expect(page.getByRole("menuitemradio", { name: "Dark" })).toHaveAttribute("aria-checked", "true");
    await page.keyboard.press("Escape");

    await toggle(page).click();
    await expect(html).not.toHaveClass(/\bdark\b/);
    await expect(toggle(page)).toHaveAttribute("aria-label", "Switch to Dark Mode");
    expect(await page.evaluate((key) => localStorage.getItem(key), THEME_KEY)).toBe("light");

    // "System" on a dark device shows dark, so the switch offers light (and saves it).
    await page.getByRole("button", { name: "Account menu" }).click();
    await page.getByRole("menuitemradio", { name: "System" }).click();
    await page.keyboard.press("Escape");
    await page.emulateMedia({ colorScheme: "dark" });
    await expect(html).toHaveClass(/\bdark\b/);
    await expect(toggle(page)).toHaveAttribute("aria-label", "Switch to Light Mode");
    await toggle(page).click();
    await expect(html).not.toHaveClass(/\bdark\b/);
    expect(await page.evaluate((key) => localStorage.getItem(key), THEME_KEY)).toBe("light");
  });

  test("pages: a section is found by its name or another word for it and opened", async ({ page }) => {
    await login(page);
    await open(page, "Settings", "pages", /^Settings/, "/settings");
    await expect(pageHeading(page, "Settings")).toBeVisible();
    await open(page, "stock", "pages", /Stock overview/, "/inventory");
    await open(page, "Categories", "pages", /^Categories/, "/products/categories");
    await open(page, "bills", "pages", /^Invoices/, "/invoices");
  });

  test("products: by English name, Sinhala name or code (any case), with their status", async ({ page }) => {
    await login(page);
    await box(page).fill("Zephyr");
    await expect(option(page, "products", /Zephyr Basmati Rice/)).toContainText("ZEP-BAS");
    await expect(option(page, "products", /Zephyr Basmati Rice/)).toContainText("Active");
    await expect(option(page, "products", /Zephyr Old Flour/)).toContainText("Inactive");
    await shot(page, "results");
    await open(page, "සෙෆිර්", "products", /Zephyr Basmati Rice/, `/products/${ids.product}`);
    await open(page, "zep-bas", "products", /Zephyr Basmati Rice/, `/products/${ids.product}`);
  });

  test("categories, shops (name, phone however typed, address) and suppliers (name, phone)", async ({ page }) => {
    await login(page);
    await open(page, "Zephyr Grains", "categories", /Zephyr Grains/, `/products?category=${ids.category}`);
    await open(page, "Zephyr Utilities", "categories", /Zephyr Utilities/, `/expenses?category=${ids.expenseCategory}`);
    await open(page, "Zephyr Corner", "shops", /Zephyr Corner Shop/, `/shops/${ids.shop}`);
    await open(page, "0717654321", "shops", /Zephyr Corner Shop/, `/shops/${ids.shop}`); // stored as 071-765 4321
    await open(page, "lotus lane", "shops", /Zephyr Corner Shop/, `/shops/${ids.shop}`);
    await open(page, "Zephyr Wholesale", "suppliers", /Zephyr Wholesale/, `/suppliers/${ids.supplier}`);
    await open(page, "077-865-4321", "suppliers", /Zephyr Wholesale/, `/suppliers/${ids.supplier}`); // stored as 077 865 4321
  });

  test("invoices, purchases (number or supplier's ref), GRNs (number or delivery ref) and batches", async ({ page }) => {
    await login(page);
    await box(page).fill("INV-ZEP-0001");
    await expect(option(page, "invoices", /INV-ZEP-0001/)).toContainText("Zephyr Corner Shop");
    await expect(option(page, "invoices", /INV-ZEP-0001/)).toContainText("Paid");
    await open(page, "inv-zep-0001", "invoices", /INV-ZEP-0001/, `/deliveries/${ids.invoice}`);
    await open(page, "PUR-ZEP-0001", "purchases", /PUR-ZEP-0001/, `/purchases/${ids.purchase}`);
    await open(page, "ZW-77810", "purchases", /PUR-ZEP-0001/, `/purchases/${ids.purchase}`);
    await open(page, "GRN-ZEP", "grns", /GRN-ZEP-0001/, `/grn/${ids.grn}`);
    await open(page, "DN-ZEP-5512", "grns", /GRN-ZEP-0001/, `/grn/${ids.grn}`);
    await open(page, "B-ZEP-001", "batches", /B-ZEP-001/, `/inventory/batches/${ids.batch}`);
  });

  test("payments (shop receipt, supplier payment, reference), adjustments (balance and stock) and expenses", async ({ page }) => {
    await login(page);
    await open(page, "RCT-ZEP-0001", "payments", /RCT-ZEP-0001/, `/payments/received/${ids.shopPayment}`);
    await open(page, "884512", "payments", /RCT-ZEP-0001/, `/payments/received/${ids.shopPayment}`);
    await open(page, "SPY-ZEP-0001", "payments", /SPY-ZEP-0001/, `/payments/supplier-payments/${ids.supplierPayment}`);
    await open(page, "BADJ-ZEP-0001", "adjustments", /BADJ-ZEP-0001/, `/payments/adjustments/${ids.balanceAdjustment}`);
    await open(page, "SADJ-ZEP-0001", "adjustments", /SADJ-ZEP-0001/, `/inventory/adjustments/${ids.stockAdjustment}`);
    await open(page, "EXP-ZEP-0001", "expenses", /EXP-ZEP-0001/, `/expenses/${ids.expense}`);
    await open(page, "generator fuel", "expenses", /EXP-ZEP-0001/, `/expenses/${ids.expense}`);
  });

  test("reports open in the report viewer", async ({ page }) => {
    await login(page);
    await open(page, "profit and loss", "reports", /^Profit and loss/, "/reports/view?report=profit-loss");
  });

  test("matches are highlighted; nothing found says so; % and _ are plain text", async ({ page }) => {
    await login(page);
    await box(page).fill("basmati");
    const rice = option(page, "products", /Zephyr Basmati Rice/);
    await expect(rice.locator("mark").first()).toHaveText("Basmati"); // the record's own spelling, marked
    await box(page).fill("qqzz-nothing-here");
    await expect(page.getByTestId("search-no-results")).toContainText("No results found");
    await expect(results(page).getByRole("option")).toHaveCount(0);
    await box(page).fill("%%");
    await expect(page.getByTestId("search-no-results")).toBeVisible(); // not every record
    await box(page).fill("__");
    await expect(page.getByTestId("search-no-results")).toBeVisible();
    await box(page).fill("x".repeat(300));
    expect((await box(page).inputValue()).length).toBe(200); // the box stops there; the server keeps 100
    await expect(page.getByTestId("search-no-results")).toBeVisible();
  });

  test("keyboard: arrows move, Enter opens, Esc closes; Ctrl+K focuses the box; the clear button empties it", async ({ page }) => {
    await login(page);
    await expect(box(page)).not.toBeFocused();
    await page.keyboard.press("Control+k");
    await expect(box(page)).toBeFocused();
    await page.keyboard.type("Zephyr");
    const options = results(page).getByRole("option");
    await expect(option(page, "suppliers", /Zephyr Wholesale/)).toBeVisible();
    const count = await options.count();
    expect(count).toBeGreaterThan(3);
    await expect(options.nth(0)).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("ArrowDown");
    await expect(options.nth(1)).toHaveAttribute("aria-selected", "true");
    await expect(options.nth(0)).toHaveAttribute("aria-selected", "false");
    await expect(box(page)).toHaveAttribute("aria-activedescendant", (await options.nth(1).getAttribute("id"))!);
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("ArrowUp"); // wraps to the last
    await expect(options.nth(count - 1)).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("ArrowDown"); // and back to the first: Zephyr Basmati Rice (active, A-Z)
    await expect(options.nth(0)).toContainText("Zephyr Basmati Rice");
    await page.keyboard.press("Escape");
    await expect(results(page)).toBeHidden();
    await expect(box(page)).not.toBeFocused();

    await box(page).click();
    await expect(results(page)).toBeVisible();
    await expect(options.nth(0)).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(new RegExp(`/products/${ids.product}$`));
    await expect(box(page)).toHaveValue(""); // ready for the next search

    await box(page).fill("abc");
    await page.getByRole("button", { name: "Clear search" }).click();
    await expect(box(page)).toHaveValue("");
    await expect(box(page)).toBeFocused();
  });

  test("recent searches show when the empty box is focused, can be used again and cleared", async ({ page }) => {
    await login(page);
    await box(page).click();
    await expect(results(page)).toContainText("Search pages, products, shops"); // nothing recent yet
    await open(page, "Zephyr Corner", "shops", /Zephyr Corner Shop/, `/shops/${ids.shop}`);
    await open(page, "INV-ZEP", "invoices", /INV-ZEP-0001/, `/deliveries/${ids.invoice}`);

    await box(page).click();
    const recent = page.getByTestId("search-recent").getByRole("option");
    await expect(recent).toHaveText(["INV-ZEP", "Zephyr Corner"]); // newest first
    await recent.filter({ hasText: "Zephyr Corner" }).click();
    await expect(box(page)).toHaveValue("Zephyr Corner");
    await expect(option(page, "shops", /Zephyr Corner Shop/)).toBeVisible();

    await page.getByRole("button", { name: "Clear search" }).click();
    await results(page).getByRole("button", { name: "Clear" }).click();
    await expect(page.getByTestId("search-recent")).toHaveCount(0);
    await page.reload();
    await box(page).click();
    await expect(page.getByTestId("search-recent")).toHaveCount(0); // cleared for good
  });

  test("records are only searched for a signed-in owner", async ({ page, playwright }) => {
    await login(page);
    const sent = page.waitForRequest((r) => r.method() === "POST" && Boolean(r.headers()["next-action"]));
    await box(page).fill("Zephyr");
    await expect(option(page, "products", /Zephyr Basmati Rice/)).toBeVisible(); // signed in: found
    const request = await sent;

    // The very same search call, sent without the session cookie: no records, only a way to the login page.
    const headers = await request.allHeaders();
    const anonymous = await playwright.request.newContext();
    try {
      const response = await anonymous.fetch(request.url(), {
        method: "POST",
        headers: Object.fromEntries(Object.entries(headers).filter(([name]) => !["cookie", "content-length", "host"].includes(name.toLowerCase()))),
        data: request.postDataBuffer() ?? undefined,
        maxRedirects: 0,
      });
      const body = await response.text();
      expect(body).not.toContain("Zephyr Basmati Rice");
      expect(body).not.toContain("ZEP-BAS");
      expect(`${response.headers()["x-action-redirect"] ?? ""} ${response.headers()["location"] ?? ""}`).toContain("/login");
    } finally {
      await anonymous.dispose();
    }
  });
});

test.describe("smaller screens", () => {
  test("tablet: the box fits beside the title without pushing the header wider", async ({ page }) => {
    await page.setViewportSize({ width: 768, height: 1024 });
    await login(page);
    await expect(box(page)).toBeVisible();
    await expect(toggle(page)).toBeVisible();
    await expect(pageHeading(page, "Dashboard")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });

  test("phone: a search button opens the search full width; a result opens its page and closes it", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await login(page);
    await expect(box(page)).toBeHidden();
    await expect(toggle(page)).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    await page.getByTestId("global-search-open").click();
    const panel = page.getByTestId("global-search-panel");
    await expect(panel).toBeVisible();
    const input = panel.getByRole("combobox", { name: "Search anything" });
    await expect(input).toBeFocused();
    expect((await panel.boundingBox())!.width).toBe(390);
    await input.fill("Zephyr Corner");
    const shop = panel.getByTestId("search-group-shops").getByRole("option", { name: /Zephyr Corner Shop/ });
    await expect(shop).toBeVisible();
    await shot(page, "phone");
    await shop.click();
    await expect(page).toHaveURL(new RegExp(`/shops/${ids.shop}$`));
    await expect(panel).toBeHidden();

    // Cancel and Esc close it too.
    await page.getByTestId("global-search-open").click();
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(panel).toBeHidden();
    await page.getByTestId("global-search-open").click();
    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();
  });
});
