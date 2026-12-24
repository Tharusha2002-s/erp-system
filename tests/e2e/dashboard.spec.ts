import type { Page } from "@playwright/test";
import { EXPECTED, FIXTURE_DATES, insertDashboardFixture } from "./fixtures/dashboard-data";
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
    for (const id of ["stock-value", "sales", "profit", "purchases", "receivables", "payables"]) {
      await expect(kpi(page, id)).toHaveText("Rs. 0.00");
    }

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
    await expect(kpi(page, "sales")).toHaveText(EXPECTED.salesMonth);
    await expect(kpi(page, "purchases")).toHaveText(EXPECTED.purchasesMonth);
    await expect(kpi(page, "receivables")).toHaveText(EXPECTED.receivables);
    await expect(kpi(page, "payables")).toHaveText(EXPECTED.payables);
    await expect(kpi(page, "profit")).toHaveText(EXPECTED.netProfit);

    await expect(page.getByTestId("kpi-stock-value")).toContainText("2 batches in stock");
    await expect(page.getByTestId("kpi-sales")).toContainText("1 invoice · Today Rs. 2,200.00");
    await expect(page.getByTestId("kpi-receivables")).toContainText("1 shop · 1 unpaid invoice");
    await expect(page.getByTestId("kpi-payables")).toContainText("1 supplier · 2 unpaid purchases");
    await expect(page.getByTestId("kpi-profit")).toContainText(`after costs and expenses · Gross ${EXPECTED.grossProfit} (5.3%)`);
    await expect(page.getByTestId("kpi-profit")).toHaveAttribute("href", "/reports/view?report=profit-loss");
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
