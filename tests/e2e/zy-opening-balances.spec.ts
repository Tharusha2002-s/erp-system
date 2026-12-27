import type { Page } from "@playwright/test";
import { formatMoney } from "../../lib/format";
import { INTEGRITY_CHECKS, runIntegrityChecks } from "../../lib/integrity/checks";
import { queryOne, withTestDb } from "./fixtures/db";
import { expect, login, test } from "./helpers";

/**
 * Opening outstanding balances (T124), end to end, with the owner's 12 cases:
 * a shop / supplier created with no opening balance owes nothing; a shop
 * created owing Rs. 25,000 and a supplier owed Rs. 40,000 appear in the
 * receivables / payables and the dashboard; partial and full payments settle
 * them; nothing is a sale, purchase, expense, profit, stock or cash movement;
 * a wrong amount is corrected by reversal / void and a new entry (editing
 * the shop or supplier never changes or repeats it); a retried save never
 * duplicates it; every integrity rule still holds.
 *
 * Runs after the other specs (alphabetical "zy-"), so their records are in
 * the database: dashboard figures are compared before / after, not absolute.
 */

const v = <T extends { filter(o: { visible: boolean }): T }>(locator: T) => locator.filter({ visible: true });
const toast = (page: Page, text: string | RegExp) => page.locator("[data-sonner-toast]").filter({ hasText: text });
const rs = (value: string | number) => formatMoney(String(value));
const ids: Record<string, string> = {};
const numbers: Record<string, string> = {};

/** a - b to the cent (figures are rupees and cents; avoids float noise). */
const diff = (a: number, b: number) => Math.round((a - b) * 100) / 100;

async function row<T extends Record<string, unknown>>(sql: string, params: unknown[] = []) {
  return (await queryOne<T>(sql, params))!;
}

/** A dashboard figure as a number ("Rs. -15,000.00" -> -15000). */
async function kpi(page: Page, id: string) {
  const text = (await v(page.getByTestId(`kpi-${id}-value`)).innerText()).replace(/Rs\.?/, "").replace(/[^0-9.-]/g, "");
  return Number(text);
}
async function dashboard(page: Page) {
  await page.goto("/dashboard");
  await expect(v(page.getByTestId("kpi-receivables-value"))).toBeVisible();
  return {
    receivables: await kpi(page, "receivables"),
    payables: await kpi(page, "payables"),
    net: await kpi(page, "net-position"),
    profit: await kpi(page, "profit"),
    stock: await kpi(page, "stock-value"),
    purchases: await kpi(page, "purchases"),
  };
}
/** Records that an opening balance must never create. */
const ledgerCounts = () =>
  row<Record<string, number>>(
    `SELECT (SELECT count(*)::int FROM cashbook_entries) AS cashbook, (SELECT count(*)::int FROM deliveries) AS deliveries,
            (SELECT count(*)::int FROM purchases) AS purchases, (SELECT count(*)::int FROM stock_movements) AS movements,
            (SELECT count(*)::int FROM stock_batches) AS batches, (SELECT count(*)::int FROM expenses) AS expenses,
            (SELECT count(*)::int FROM customer_payments) AS shop_payments, (SELECT count(*)::int FROM supplier_payments) AS supplier_payments`,
  );
const cashBalance = async () => Number((await row<{ cash: string }>("SELECT COALESCE(sum(CASE WHEN direction = 'IN' THEN amount ELSE -amount END), 0)::text AS cash FROM cashbook_entries")).cash);

async function createShop(page: Page, name: string, opening?: string, note?: string) {
  await page.goto("/shops/new");
  await v(page.getByLabel("Shop name")).fill(name);
  if (opening !== undefined) await v(page.getByLabel("Opening outstanding balance (Rs.)")).fill(opening);
  if (note) await v(page.getByLabel("Opening balance note")).fill(note);
  await page.getByRole("button", { name: "Create shop" }).click();
}
async function createSupplier(page: Page, name: string, opening?: string, note?: string) {
  await page.goto("/suppliers/new");
  await v(page.getByLabel("Supplier name")).fill(name);
  if (opening !== undefined) await v(page.getByLabel("Opening outstanding payable (Rs.)")).fill(opening);
  if (note) await v(page.getByLabel("Opening balance note")).fill(note);
  await page.getByRole("button", { name: "Create supplier" }).click();
}
const idFrom = (page: Page, kind: "shops" | "suppliers") => page.url().match(new RegExp(`${kind}/([0-9a-f-]{36})`))![1];

/** Pays the given items with the normal payment form. */
async function pay(page: Page, url: string, amount: string, parts: Record<string, string>) {
  await page.goto(url);
  for (const [number, part] of Object.entries(parts)) {
    await v(page.getByRole("checkbox", { name: `Pay ${number}` })).check();
    await v(page.getByLabel(`Amount for ${number}`)).fill(part);
  }
  await v(page.getByLabel("Payment amount")).fill(amount);
  await v(page.getByRole("button", { name: "Review payment" })).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Confirm payment" }).click();
}

async function expectOpeningCard(page: Page, figures: { amount: number; paid: number; owed: number; status: RegExp }) {
  const card = v(page.getByTestId("opening-balance"));
  await expect(card.getByTestId("opening-amount")).toHaveText(rs(figures.amount));
  await expect(card.getByTestId("opening-paid")).toHaveText(rs(figures.paid));
  await expect(card.getByTestId("opening-outstanding")).toHaveText(rs(figures.owed));
  await expect(card.getByTestId("opening-status")).toHaveText(figures.status);
}

let before: Awaited<ReturnType<typeof dashboard>>;
let counts: Record<string, number>;
let cash = 0;

test.describe.configure({ mode: "serial", timeout: 180_000 });

test.describe("opening outstanding balances (T124)", () => {
  test("1, 3: a shop and a supplier created with no opening balance owe nothing; a negative amount is refused", async ({ page }) => {
    await login(page);
    await createShop(page, "OB Shop Minus", "-500");
    await expect(v(page.getByText("The opening balance can't be negative."))).toBeVisible();
    expect((await row<{ n: number }>("SELECT count(*)::int AS n FROM shops WHERE name = 'OB Shop Minus'")).n).toBe(0);

    await createShop(page, "OB Zero Shop");
    await expect(toast(page, "Shop created.")).toBeVisible();
    ids.zeroShop = idFrom(page, "shops");
    await expect(v(page.getByTestId("shop-outstanding"))).toHaveText(rs(0));
    await expect(v(page.getByTestId("opening-none"))).toBeVisible();

    await createSupplier(page, "OB Zero Supplier", "0");
    await expect(toast(page, "Supplier created.")).toBeVisible();
    ids.zeroSupplier = idFrom(page, "suppliers");
    await expect(v(page.getByTestId("supplier-outstanding"))).toHaveText(rs(0));
    await expect(v(page.getByTestId("opening-none"))).toBeVisible();

    const none = await row<{ shop: number; supplier: number }>(
      "SELECT (SELECT count(*)::int FROM shop_balance_adjustments WHERE shop_id = $1) AS shop, (SELECT count(*)::int FROM supplier_opening_balances WHERE supplier_id = $2) AS supplier",
      [ids.zeroShop, ids.zeroSupplier],
    );
    expect(none).toEqual({ shop: 0, supplier: 0 });
  });

  test("2: a shop created owing Rs. 25,000 is a receivable item, not a sale", async ({ page }) => {
    await login(page);
    before = await dashboard(page);
    counts = await ledgerCounts();
    cash = await cashBalance();

    await createShop(page, "OB Shop 25K", "25,000", "Old credit book");
    await expect(toast(page, "Shop created.")).toBeVisible();
    ids.shop = idFrom(page, "shops");
    await expect(v(page.getByTestId("shop-outstanding"))).toHaveText(rs(25000));
    await expect(v(page.getByTestId("shop-account-opening"))).toHaveText(rs(25000));
    await expect(v(page.getByTestId("shop-account-invoiced"))).toHaveText(rs(0));
    await expectOpeningCard(page, { amount: 25000, paid: 0, owed: 25000, status: /Unpaid/ });
    await expect(v(page.getByTestId("opening-balance"))).toContainText("Old credit book");

    const sba = await row<Record<string, string>>(
      `SELECT adjustment_number AS number, direction::text AS direction, amount::text AS amount, balance_before::text AS before, balance_after::text AS after, notes,
              (SELECT count(*)::text FROM audit_logs l WHERE l.action = 'shop.opening_balance' AND l.entity_id = a.id::text) AS audit
       FROM shop_balance_adjustments a WHERE shop_id = $1 AND type = 'OPENING_BALANCE'`,
      [ids.shop],
    );
    expect(sba).toMatchObject({ direction: "INCREASE", amount: "25000.00", before: "0.00", after: "25000.00", notes: "Old credit book", audit: "1" });
    numbers.shop = sba.number;

    await page.goto(`/payments/receivables?q=OB Shop 25K`);
    await expect(v(page.getByTestId("receivable-row"))).toContainText(rs(25000));
  });

  test("4: a supplier created owed Rs. 40,000 is a payable item, not a purchase", async ({ page }) => {
    await login(page);
    await createSupplier(page, "OB Supplier 40K", "40000", "Owed for old stock");
    await expect(toast(page, "Supplier created.")).toBeVisible();
    ids.supplier = idFrom(page, "suppliers");
    await expect(v(page.getByTestId("supplier-outstanding"))).toHaveText(rs(40000));
    await expect(v(page.getByTestId("supplier-account-opening"))).toHaveText(rs(40000));
    await expectOpeningCard(page, { amount: 40000, paid: 0, owed: 40000, status: /Unpaid/ });

    const sob = await row<Record<string, string>>(
      `SELECT balance_number AS number, status::text AS status, amount::text AS amount, notes,
              (SELECT count(*)::text FROM audit_logs l WHERE l.action = 'supplier.opening_balance' AND l.entity_id = o.id::text) AS audit
       FROM supplier_opening_balances o WHERE supplier_id = $1`,
      [ids.supplier],
    );
    expect(sob).toMatchObject({ status: "POSTED", amount: "40000.00", notes: "Owed for old stock", audit: "1" });
    expect(sob.number).toMatch(/^SOB-\d{4}-\d{6}$/);
    numbers.supplier = sob.number;

    await page.goto(`/payments/payables?q=OB Supplier 40K`);
    await expect(v(page.getByTestId("payable-row")).getByTestId("payable-outstanding")).toHaveText(rs(40000));
    await page.goto(`/payments/suppliers/${ids.supplier}`);
    await expect(v(page.getByTestId("supplier-account-outstanding"))).toHaveText(rs(40000));
    await expect(v(page.getByTestId("supplier-opening-outstanding"))).toHaveText(rs(40000));

    await page.goto(`/reports/view?report=supplier-statement&supplier=${ids.supplier}`);
    await expect(v(page.getByTestId("report-row")).filter({ hasText: numbers.supplier })).toContainText("Opening balance owed before the ERP");
    await page.goto(`/reports/view?report=payables&supplier=${ids.supplier}`);
    await expect(v(page.getByTestId("report-row"))).toContainText(rs(40000));
  });

  test("9, 10: dashboard receivables +25,000, payables +40,000, net -15,000; no sale, purchase, profit, stock or cash", async ({ page }) => {
    await login(page);
    const after = await dashboard(page);
    expect(diff(after.receivables, before.receivables)).toBe(25000);
    expect(diff(after.payables, before.payables)).toBe(40000);
    expect(diff(after.net, before.net)).toBe(-15000);
    expect(after.net).toBe(diff(after.receivables, after.payables));
    expect({ profit: after.profit, stock: after.stock, purchases: after.purchases }).toEqual({ profit: before.profit, stock: before.stock, purchases: before.purchases });
    expect(await ledgerCounts()).toEqual(counts); // no cashbook entry, invoice, purchase, stock, expense or payment
    expect(await cashBalance()).toBe(cash);
  });

  test("5, 7: shop payments settle the opening balance, partly then in full", async ({ page }) => {
    await login(page);
    await pay(page, `/payments/collect?shop=${ids.shop}`, "10000", { [numbers.shop]: "10000" });
    await expect(toast(page, "Payment recorded.")).toBeVisible();
    await page.goto(`/shops/${ids.shop}`);
    await expect(v(page.getByTestId("shop-outstanding"))).toHaveText(rs(15000));
    await expectOpeningCard(page, { amount: 25000, paid: 10000, owed: 15000, status: /Partially paid/ });
    await expect(v(page.getByTestId("shop-account-paid"))).toHaveText(rs(10000));

    await pay(page, `/payments/collect?shop=${ids.shop}`, "15000", { [numbers.shop]: "15000" });
    await expect(toast(page, "Payment recorded.")).toBeVisible();
    await expect(v(page.getByText(`Opening balance · `)).first()).toBeVisible(); // the receipt names what it paid
    await page.goto(`/shops/${ids.shop}`);
    await expect(v(page.getByTestId("shop-outstanding"))).toHaveText(rs(0));
    await expectOpeningCard(page, { amount: 25000, paid: 25000, owed: 0, status: /^Paid$/ });
    const status = await row<{ status: string; paid: string }>("SELECT payment_status::text AS status, paid_amount::text AS paid FROM shop_balance_adjustments WHERE adjustment_number = $1", [numbers.shop]);
    expect(status).toEqual({ status: "PAID", paid: "25000.00" });
  });

  test("6, 8: supplier payments settle the opening balance, partly then in full; a paid opening balance can't be voided", async ({ page }) => {
    await login(page);
    await pay(page, `/payments/pay-supplier?supplier=${ids.supplier}`, "15000", { [numbers.supplier]: "15000" });
    await expect(toast(page, "Supplier payment recorded")).toBeVisible();
    await expect(v(page.getByTestId("supplier-payment-item"))).toContainText("Opening balance");
    await page.goto(`/suppliers/${ids.supplier}`);
    await expect(v(page.getByTestId("supplier-outstanding"))).toHaveText(rs(25000));
    await expectOpeningCard(page, { amount: 40000, paid: 15000, owed: 25000, status: /Partially paid/ });
    await expect(v(page.getByRole("button", { name: "Void opening balance" }))).toHaveCount(0);

    await pay(page, `/payments/pay-supplier?supplier=${ids.supplier}`, "25000", { [numbers.supplier]: "25000" });
    await expect(toast(page, "Supplier payment recorded")).toBeVisible();
    await page.goto(`/suppliers/${ids.supplier}`);
    await expect(v(page.getByTestId("supplier-outstanding"))).toHaveText(rs(0));
    await expectOpeningCard(page, { amount: 40000, paid: 40000, owed: 0, status: /^Paid$/ });
    const status = await row<{ status: string; paid: string; allocations: number }>(
      "SELECT payment_status::text AS status, paid_amount::text AS paid, (SELECT count(*)::int FROM supplier_payment_allocations a WHERE a.opening_balance_id = o.id) AS allocations FROM supplier_opening_balances o WHERE balance_number = $1",
      [numbers.supplier],
    );
    expect(status).toEqual({ status: "PAID", paid: "40000.00", allocations: 2 });
  });

  test("9: after the payments the dashboard is back where it started; only the payments moved cash", async ({ page }) => {
    await login(page);
    const after = await dashboard(page);
    expect(after.receivables).toBe(before.receivables);
    expect(after.payables).toBe(before.payables);
    expect(after.net).toBe(before.net);
    expect(after.profit).toBe(before.profit); // collections and supplier payments are never profit
    expect(after.stock).toBe(before.stock);
    const now = await ledgerCounts();
    expect(now).toEqual({ ...counts, cashbook: counts.cashbook + 4, shop_payments: counts.shop_payments + 2, supplier_payments: counts.supplier_payments + 2 });
    expect(diff(await cashBalance(), cash)).toBe(25000 - 40000); // money in from the shop, money out to the supplier
  });

  test("12: editing the shop or supplier never changes or repeats the opening balance; a wrong one is reversed / voided and entered again", async ({ page }) => {
    await login(page);
    // Shop: Rs. 5,000 entered by mistake, the right figure is Rs. 4,500.
    await createShop(page, "OB Fix Shop", "5000");
    await expect(toast(page, "Shop created.")).toBeVisible();
    ids.fixShop = idFrom(page, "shops");
    await expect(page.getByRole("button", { name: "Delete" })).toBeDisabled(); // it has a balance record
    await page.getByRole("link", { name: "Edit" }).click();
    await expect(v(page.getByLabel("Opening outstanding balance (Rs.)"))).toHaveCount(0); // not on the edit form
    await v(page.getByLabel("City / town")).fill("Matale");
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(v(page.getByTestId("shop-outstanding"))).toHaveText(rs(5000));
    await page.goto(`/shops/${ids.fixShop}/opening-balance`);
    await expect(v(page.getByTestId("opening-exists"))).toBeVisible(); // a second one is never offered
    await page.goto(`/shops/${ids.fixShop}`);
    await v(page.getByTestId("opening-number")).click();
    await v(page.getByRole("button", { name: "Reverse adjustment" })).click();
    await page.getByRole("dialog").getByLabel("Reason").fill("Wrong opening amount");
    await page.getByRole("dialog").getByRole("button", { name: "Reverse adjustment" }).click();
    await expect(toast(page, /Adjustment reversed by SBA-/)).toBeVisible();
    await page.goto(`/shops/${ids.fixShop}`);
    await expect(v(page.getByTestId("shop-outstanding"))).toHaveText(rs(0));
    await v(page.getByRole("link", { name: "Add opening balance" })).click();
    await v(page.getByLabel("Opening outstanding balance (Rs.)")).fill("4500");
    await page.getByRole("button", { name: "Save opening balance" }).click();
    await expect(toast(page, "Opening balance saved.")).toBeVisible();
    await expect(v(page.getByTestId("shop-outstanding"))).toHaveText(rs(4500));
    await expectOpeningCard(page, { amount: 4500, paid: 0, owed: 4500, status: /Unpaid/ });
    const shopRows = await row<{ openings: number; in_force: number }>(
      `SELECT count(*)::int AS openings, (count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM shop_balance_adjustments r WHERE r.reversal_of_id = a.id)))::int AS in_force
       FROM shop_balance_adjustments a WHERE shop_id = $1 AND type = 'OPENING_BALANCE'`,
      [ids.fixShop],
    );
    expect(shopRows).toEqual({ openings: 2, in_force: 1 });

    // Supplier: Rs. 7,000 entered by mistake, the right figure is Rs. 6,500.
    await createSupplier(page, "OB Fix Supplier", "7000");
    await expect(toast(page, "Supplier created.")).toBeVisible();
    ids.fixSupplier = idFrom(page, "suppliers");
    await expect(page.getByRole("button", { name: "Delete" })).toBeDisabled();
    await page.getByRole("link", { name: "Edit" }).click();
    await expect(v(page.getByLabel("Opening outstanding payable (Rs.)"))).toHaveCount(0);
    await v(page.getByLabel("Notes")).fill("Edited after creation");
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(v(page.getByTestId("supplier-outstanding"))).toHaveText(rs(7000));
    await v(page.getByRole("button", { name: "Void opening balance" })).click();
    await page.getByRole("dialog").getByLabel("Reason").fill("Wrong opening amount");
    await page.getByRole("dialog").getByRole("button", { name: "Void opening balance" }).click();
    await expect(toast(page, /Opening balance SOB-.* voided/)).toBeVisible();
    await expect(v(page.getByTestId("supplier-outstanding"))).toHaveText(rs(0));
    await expect(v(page.getByTestId("opening-voided"))).toContainText("Wrong opening amount");
    await v(page.getByRole("link", { name: "Add opening balance" })).click();
    await v(page.getByLabel("Opening outstanding payable (Rs.)")).fill("6500");
    await page.getByRole("button", { name: "Save opening balance" }).click();
    await expect(toast(page, "Opening balance saved.")).toBeVisible();
    await expect(v(page.getByTestId("supplier-outstanding"))).toHaveText(rs(6500));
    const supplierRows = await row<{ posted: number; voided: number }>(
      "SELECT (count(*) FILTER (WHERE status = 'POSTED'))::int AS posted, (count(*) FILTER (WHERE status = 'VOIDED'))::int AS voided FROM supplier_opening_balances WHERE supplier_id = $1",
      [ids.fixSupplier],
    );
    expect(supplierRows).toEqual({ posted: 1, voided: 1 });
  });

  test("12: a retried save never creates a second shop, supplier or opening balance", async ({ page }) => {
    await login(page);
    const replayLast = async (save: () => Promise<void>, done: RegExp) => {
      const posted = page.waitForRequest((r) => r.method() === "POST" && Boolean(r.headers()["next-action"]));
      await save();
      const request = await posted;
      await expect(page).toHaveURL(done);
      const replay = await page.request.post(request.url(), { headers: request.headers(), data: request.postDataBuffer()! });
      expect(replay.status()).toBeLessThan(500);
    };
    await replayLast(() => createShop(page, "OB Retry Shop", "2000"), /\/shops\/[0-9a-f-]{36}/);
    await replayLast(() => createSupplier(page, "OB Retry Supplier", "3000"), /\/suppliers\/[0-9a-f-]{36}/);
    await replayLast(async () => {
      await page.goto(`/shops/${ids.zeroShop}/opening-balance`);
      await v(page.getByLabel("Opening outstanding balance (Rs.)")).fill("1000");
      await page.getByRole("button", { name: "Save opening balance" }).click();
    }, /\/shops\/[0-9a-f-]{36}\?notice=opening-balance-saved|\/shops\/[0-9a-f-]{36}$/);

    const n = await row<Record<string, number>>(
      `SELECT (SELECT count(*)::int FROM shops WHERE name = 'OB Retry Shop') AS shops,
              (SELECT count(*)::int FROM shop_balance_adjustments a JOIN shops s ON s.id = a.shop_id WHERE s.name = 'OB Retry Shop') AS shop_openings,
              (SELECT count(*)::int FROM suppliers WHERE name = 'OB Retry Supplier') AS suppliers,
              (SELECT count(*)::int FROM supplier_opening_balances o JOIN suppliers s ON s.id = o.supplier_id WHERE s.name = 'OB Retry Supplier') AS supplier_openings,
              (SELECT count(*)::int FROM shop_balance_adjustments WHERE shop_id = $1) AS zero_shop_openings`,
      [ids.zeroShop],
    );
    expect(n).toEqual({ shops: 1, shop_openings: 1, suppliers: 1, supplier_openings: 1, zero_shop_openings: 1 });
  });

  test("11: every integrity rule holds for these records (the opening-balance rules R6, P5, P6 included)", async () => {
    const own = new Set(
      (
        await withTestDb(
          async (c) =>
            (
              await c.query<{ n: string }>(
                `SELECT a.adjustment_number AS n FROM shop_balance_adjustments a JOIN shops s ON s.id = a.shop_id WHERE s.name LIKE 'OB %'
                 UNION ALL SELECT o.balance_number FROM supplier_opening_balances o JOIN suppliers s ON s.id = o.supplier_id WHERE s.name LIKE 'OB %'
                 UNION ALL SELECT p.receipt_number FROM customer_payments p JOIN shops s ON s.id = p.shop_id WHERE s.name LIKE 'OB %'
                 UNION ALL SELECT p.payment_number FROM supplier_payments p JOIN suppliers s ON s.id = p.supplier_id WHERE s.name LIKE 'OB %'
                 UNION ALL SELECT name FROM shops WHERE name LIKE 'OB %' UNION ALL SELECT name FROM suppliers WHERE name LIKE 'OB %'`,
              )
            ).rows,
        )
      ).map((r) => r.n),
    );
    expect(own.size).toBeGreaterThan(10);
    const results = await withTestDb((client) => runIntegrityChecks((sql) => client.query(sql)));
    expect(results).toHaveLength(INTEGRITY_CHECKS.length);
    expect(INTEGRITY_CHECKS.map((c) => c.id)).toEqual(expect.arrayContaining(["R6", "P5", "P6"]));
    const broken = results.flatMap(({ check, violations }) => violations.filter((r) => Object.values(r).some((value) => own.has(String(value)))).map((r) => ({ id: check.id, r })));
    expect(broken).toEqual([]);
    for (const id of ["R6", "P5", "P6"]) expect(results.find((r) => r.check.id === id)!.violations).toEqual([]);
  });
});
