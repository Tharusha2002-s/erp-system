import type { Page } from "@playwright/test";
import { EXPECTED, FIXTURE_DATES, insertDashboardFixture } from "./fixtures/dashboard-data";
import { withTestDb } from "./fixtures/db";
import { THEME_KEY } from "../../lib/theme";
import { MODULES, expect, login, pageHeading, test } from "./helpers";

/**
 * Dashboard tests. The first group runs against the empty test schema; the
 * second inserts a hand-checkable fixture and verifies every figure.
 * Runs after auth.spec.ts (file order, one worker).
 */

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const monthLong = (day: string) => `${MONTHS[Number(day.slice(5, 7)) - 1]} ${day.slice(0, 4)}`;

const kpi = (page: Page, id: string) => page.getByTestId(`kpi-${id}-value`);
const overview = (page: Page, id: string) => page.getByTestId(`overview-${id}`).locator("dd");

async function expectNoHorizontalScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, "page should not scroll horizontally").toBeLessThanOrEqual(0);
}

test.describe("dashboard with an empty database", () => {
  test("shows real zeros and empty states, never sample data", async ({ page }) => {
    await login(page);
    await expect(pageHeading(page, "Dashboard")).toBeVisible();
    await expect(page.getByTestId("no-transactions-notice")).toBeVisible();

    await expect(kpi(page, "products")).toHaveText("0");
    for (const id of ["stock-value", "sales", "gross-profit", "expenses", "profit", "cash", "purchases", "collections", "supplier-payments", "receivables", "payables", "net-position"]) {
      await expect(kpi(page, id)).toHaveText("Rs. 0.00");
    }
    for (const id of ["deliveries", "low-stock", "out-of-stock"]) await expect(kpi(page, id)).toHaveText("0");
    // Nothing this month and nothing last month: no change, never an invented trend.
    await expect(page.getByTestId("kpi-sales-delta")).toContainText("No change");

    await expect(page.getByText("No sales recorded yet")).toBeVisible();
    await expect(page.getByText("No purchases recorded yet")).toBeVisible();
    await expect(page.getByText("No low-stock products")).toBeVisible();
    await expect(page.getByText("No sales yet")).toBeVisible();
    await expect(page.getByText("No purchases yet")).toBeVisible();
    await expect(page.getByText("No deliveries yet")).toBeVisible();
    await expect(overview(page, "gross-profit")).toHaveText("Rs. 0.00");
    await expect(overview(page, "cash-balance")).toHaveText("Rs. 0.00");
  });
});

test.describe("dashboard with recorded transactions", () => {
  // Serial: the fixture is inserted once; a failure must not re-run it in a fresh worker.
  test.describe.configure({ mode: "serial" });
  test.beforeAll(async () => {
    await insertDashboardFixture();
  });

  test("summary cards match hand-calculated totals", async ({ page }) => {
    await login(page);
    await expect(page.getByTestId("no-transactions-notice")).toHaveCount(0);

    await expect(kpi(page, "products")).toHaveText(EXPECTED.products);
    await expect(kpi(page, "stock-value")).toHaveText(EXPECTED.stockValue);
    await expect(kpi(page, "sales")).toHaveText(EXPECTED.salesToday);
    await expect(kpi(page, "purchases")).toHaveText(EXPECTED.purchasesMonth);
    await expect(kpi(page, "receivables")).toHaveText(EXPECTED.receivables);
    await expect(kpi(page, "payables")).toHaveText(EXPECTED.payables);
    await expect(kpi(page, "profit")).toHaveText(EXPECTED.netProfitToday);

    await expect(page.getByTestId("kpi-stock-value")).toContainText("2 batches in stock");
    await expect(page.getByTestId("kpi-sales")).toContainText("Today's revenue");
    await expect(page.getByTestId("kpi-sales")).toContainText("1 invoice today · voided ones excluded"); // D3 is voided
    await expect(page.getByTestId("kpi-receivables")).toContainText("1 shop · 1 unpaid invoice");
    await expect(page.getByTestId("kpi-payables")).toContainText("1 supplier · 2 unpaid purchases");
    await expect(page.getByTestId("kpi-profit")).toContainText("Today's profit − today's expenses");
    const { today } = FIXTURE_DATES;
    await expect(page.getByTestId("kpi-profit")).toHaveAttribute("href", `/reports/view?report=profit-loss&period=custom&from=${today}&to=${today}`);
  });

  test("grouped cards: every figure from the same calculations, trends against the same days of last month", async ({ page }) => {
    await login(page);
    for (const title of ["Financial overview", "Balances", "Purchasing & sales", "Inventory"]) {
      await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
    }
    await expect(page.getByTestId("kpi-group-today")).toContainText(`Today ·`); // the Financial overview is today's
    await expect(kpi(page, "gross-profit")).toHaveText(EXPECTED.grossProfitToday);
    await expect(page.getByTestId("kpi-gross-profit")).toContainText("5.3% margin");
    await expect(kpi(page, "expenses")).toHaveText(EXPECTED.expensesToday);
    await expect(kpi(page, "cash")).toHaveText(EXPECTED.cashBalance);
    await expect(kpi(page, "collections")).toHaveText(EXPECTED.collectionsMonth);
    await expect(kpi(page, "supplier-payments")).toHaveText(EXPECTED.supplierPaymentsMonth);
    await expect(kpi(page, "deliveries")).toHaveText("1"); // D1 (D3 is voided, D2 last month)
    await expect(kpi(page, "net-position")).toHaveText("-Rs. 3,300.00"); // 1,200 - 4,500
    await expect(kpi(page, "low-stock")).toHaveText("1"); // Soap 10 <= 20
    await expect(kpi(page, "out-of-stock")).toHaveText("1"); // Biscuit
    await expect(page.getByTestId("kpi-low-stock-meter")).toHaveAttribute("aria-valuenow", "1");
    await expect(page.getByTestId("kpi-low-stock")).toContainText("1 of 3 active products");

    // Last month's records are dated the 15th: inside "the same days of last month" only from the 15th on.
    const { today } = FIXTURE_DATES;
    const day = Number(today.slice(8, 10));
    const label = day === 1 ? `vs 1 ${MONTHS[(Number(today.slice(5, 7)) + 10) % 12]}` : `vs 1–`;
    // Today's cards are compared with yesterday, when nothing was sold: the change is the amount itself.
    await expect(page.getByTestId("kpi-sales-delta")).toContainText("vs yesterday");
    await expect(page.getByTestId("kpi-sales-delta")).toContainText("+Rs. 2,200.00");
    await expect(page.getByTestId("kpi-profit-delta")).toContainText("+Rs. 116.67");
    await expect(page.getByTestId("kpi-expenses-delta")).toContainText("No change");
    // The month's purchasing & sales cards still compare with the same days of last month.
    await expect(page.getByTestId("kpi-purchases-delta")).toContainText(label);
    if (day >= 15) {
      await expect(page.getByTestId("kpi-purchases-delta")).toContainText("−70.0%"); // 1,500 vs 5,000
      await expect(page.getByTestId("kpi-deliveries-delta")).toContainText("No change"); // 1 vs 1
    } else {
      await expect(page.getByTestId("kpi-purchases-delta")).toContainText("+Rs. 1,500.00");
      await expect(page.getByTestId("kpi-deliveries-delta")).toContainText("+1");
    }
    await expect(page.getByTestId("kpi-purchases").getByRole("img", { name: /Purchases by month, last 12 months/ })).toBeVisible();
    await expect(page.getByTestId("kpi-cash")).toHaveAttribute("href", "/reports/view?report=cashbook"); // the cashbook page was removed (T130)
  });

  test("business overview matches hand-calculated totals", async ({ page }) => {
    await login(page);
    await expect(overview(page, "gross-profit")).toHaveText(EXPECTED.grossProfit);
    await expect(overview(page, "collections")).toHaveText(EXPECTED.collectionsMonth);
    await expect(overview(page, "supplier-payments")).toHaveText(EXPECTED.supplierPaymentsMonth);
    await expect(overview(page, "expenses")).toHaveText(EXPECTED.expensesMonth);
    await expect(overview(page, "cash-balance")).toHaveText(EXPECTED.cashBalance);
    await expect(overview(page, "shops")).toHaveText("2");
    await expect(overview(page, "suppliers")).toHaveText("1");
    await expect(overview(page, "low-stock")).toHaveText(EXPECTED.lowStockCount);
  });

  test("lists show recent records and exclude voided sales", async ({ page }) => {
    await login(page);
    const sales = page.getByTestId("recent-sales");
    await expect(sales.locator("li")).toHaveCount(2);
    await expect(sales.locator("li").nth(0)).toContainText("INV-TEST-0001");
    await expect(sales.locator("li").nth(0)).toContainText("Partially paid");
    await expect(sales.locator("li").nth(1)).toContainText("INV-TEST-0002");
    await expect(sales.locator("li").nth(1)).toContainText("Paid");
    await expect(sales).not.toContainText("INV-TEST-0003");

    const purchases = page.getByTestId("recent-purchases");
    await expect(purchases.locator("li").nth(0)).toContainText("PUR-TEST-0002");
    await expect(purchases.locator("li").nth(0)).toContainText("Unpaid");
    await expect(purchases.locator("li").nth(1)).toContainText("Rs. 5,000.00");

    const deliveries = page.getByTestId("recent-deliveries");
    await expect(deliveries.locator("li").nth(0)).toContainText("INV-TEST-0003");
    await expect(deliveries.locator("li").nth(0)).toContainText("Voided");
    await expect(deliveries.locator("li")).toHaveCount(3);

    const lowStock = page.getByTestId("low-stock");
    await expect(lowStock.locator("li")).toHaveCount(2);
    await expect(lowStock.locator("li").nth(0)).toContainText("Biscuit");
    await expect(lowStock.locator("li").nth(0)).toContainText("බිස්කට්");
    await expect(lowStock.locator("li").nth(0)).toContainText("Out of stock");
    await expect(lowStock.locator("li").nth(1)).toContainText("Soap");
    await expect(lowStock.locator("li").nth(1)).toContainText("10 pcs");
    await expect(lowStock).not.toContainText("Rice");
  });

  test("monthly charts plot the right months with hover and table views", async ({ page }) => {
    await login(page);
    const { today, previous } = FIXTURE_DATES;

    const sales = page.getByTestId("chart-sales");
    const currentBar = sales.getByRole("button", { name: `${monthLong(today)}: Rs. 2,200.00` });
    await expect(currentBar).toBeVisible();
    await expect(sales.getByRole("button", { name: `${monthLong(previous)}: Rs. 920.00` })).toBeVisible();
    await expect(sales.getByRole("button")).toHaveCount(12);
    await expect(page.getByTestId("chart-sales-current")).toHaveText(`Rs. 2,200.00${monthLong(today)}`);
    await expect(page.getByTestId("chart-purchases-current")).toHaveText(`Rs. 1,500.00${monthLong(today)}`);

    await currentBar.hover();
    await expect(sales.getByRole("tooltip")).toContainText("Rs. 2,200.00");

    await sales.getByText("View as table").click();
    await expect(sales.getByRole("row", { name: `${monthLong(previous)} Rs. 920.00` })).toBeVisible();

    const purchases = page.getByTestId("chart-purchases");
    await expect(purchases.getByRole("button", { name: `${monthLong(today)}: Rs. 1,500.00` })).toBeVisible();
    await expect(purchases.getByRole("button", { name: `${monthLong(previous)}: Rs. 5,000.00` })).toBeVisible();

    // Keyboard focus shows the same detail as hover.
    await purchases.getByRole("button", { name: `${monthLong(previous)}: Rs. 5,000.00` }).focus();
    await expect(purchases.getByRole("tooltip")).toContainText("Rs. 5,000.00");
  });

  test("summary cards link to their modules", async ({ page }) => {
    await login(page);
    await page.getByTestId("kpi-products").click();
    await expect(page).toHaveURL(/\/products$/);
    await expect(pageHeading(page, "Products")).toBeVisible();
  });

  // Last in this group: it records two expenses (the figures above are checked first).
  test("today's cards follow a new expense at once, by its expense date; yesterday's only counts for the comparison", async ({ page }) => {
    await login(page);
    const { today } = FIXTURE_DATES;
    const [y, mo, d] = today.split("-").map(Number);
    const yesterday = new Date(Date.UTC(y, mo - 1, d - 1)).toISOString().slice(0, 10);
    await withTestDb((c) => c.query("INSERT INTO expense_categories (id, name, updated_at) VALUES (gen_random_uuid(), 'Dashboard Daily Test', now()) ON CONFLICT (name) DO NOTHING"));
    const record = async (amount: string, date: string, description: string) => {
      await page.goto("/expenses/new");
      await page.getByLabel("Category").selectOption({ label: "Dashboard Daily Test" });
      await page.getByLabel("Amount").fill(amount);
      await page.getByLabel("Expense date").fill(date);
      await page.getByLabel("Description").fill(description);
      await page.getByRole("button", { name: "Save expense" }).click();
      await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Expense recorded" })).toBeVisible();
    };
    await record("40", today, "Tea for the loaders (dashboard test)");
    await record("25", yesterday, "Yesterday's parking (dashboard test)");

    await page.goto("/dashboard");
    await expect(kpi(page, "expenses")).toHaveText("Rs. 40.00"); // today's only, by expense date
    await expect(page.getByTestId("kpi-expenses")).toContainText("1 expense dated today");
    await expect(kpi(page, "profit")).toHaveText("Rs. 76.67"); // 116.67 − 40.00
    await expect(kpi(page, "sales")).toHaveText(EXPECTED.salesToday); // an expense never changes revenue or profit
    await expect(kpi(page, "gross-profit")).toHaveText(EXPECTED.grossProfitToday);
    await expect(page.getByTestId("kpi-expenses-delta")).toContainText("+60.0%"); // 40 vs yesterday's 25
    await expect(page.getByTestId("kpi-profit-delta")).toContainText("+Rs. 101.67"); // 76.67 vs yesterday's −25.00
    await page.getByTestId("kpi-expenses").click();
    await expect(page).toHaveURL(new RegExp(`/expenses\\?from=${today}&to=${today}$`));
  });
});

test.describe("responsive layout", () => {
  for (const [name, viewport] of [
    ["mobile", { width: 390, height: 844 }],
    ["tablet", { width: 820, height: 1180 }],
    ["desktop", { width: 1440, height: 900 }],
  ] as const) {
    test(`${name}: dashboard fits without horizontal scrolling`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await login(page);
      await expect(kpi(page, "sales")).toBeVisible();
      await expect(page.getByTestId("recent-deliveries").locator("li").first()).toBeVisible();
      await expectNoHorizontalScroll(page);
      // Opt-in visual review: E2E_SCREENSHOTS=<dir> npm run test:e2e
      if (process.env.E2E_SCREENSHOTS) {
        await page.screenshot({ path: `${process.env.E2E_SCREENSHOTS}/dashboard-${name}.png`, fullPage: true });
        // The same page in dark mode (a screen-only look, stored per device).
        await page.evaluate((key) => localStorage.setItem(key, "dark"), THEME_KEY);
        await page.reload();
        await expect(kpi(page, "sales")).toBeVisible();
        await page.screenshot({ path: `${process.env.E2E_SCREENSHOTS}/dashboard-${name}-dark.png`, fullPage: true });
        await page.evaluate((key) => localStorage.removeItem(key), THEME_KEY);
        await page.reload();
      }

      const sidebar = page.getByRole("complementary");
      if (viewport.width >= 1024) {
        await expect(sidebar).toBeVisible();
      } else {
        await expect(sidebar).toBeHidden();
        await expect(page.getByRole("button", { name: "Open navigation menu" })).toBeVisible();
      }
    });
  }

  test("every module page fits on mobile and shows its title in the header", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await login(page);
    for (const [path, label] of MODULES) {
      await page.goto(path);
      await expect(pageHeading(page, label)).toBeVisible();
      await expectNoHorizontalScroll(page);
    }
  });
});
