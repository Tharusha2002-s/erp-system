import type { Page } from "@playwright/test";
import { THEME_KEY } from "../../lib/theme";
import { expect, login, pageHeading, test } from "./helpers";

/**
 * Sidebar navigation (T126): groups that open and close, the current page's
 * group opened and its link marked (also for direct URLs and reloads), the
 * collapsed icon rail with tooltips and fly-out panels, and the phone drawer.
 * Read-only: it only navigates, so it can run anywhere in the suite.
 */

const sidebar = (page: Page) => page.getByRole("complementary");
const group = (page: Page, name: string) => sidebar(page).getByRole("button", { name, exact: true });
const link = (page: Page, name: string) => sidebar(page).getByRole("link", { name, exact: true });

async function shot(page: Page, name: string) {
  if (process.env.E2E_SCREENSHOTS) await page.screenshot({ path: `${process.env.E2E_SCREENSHOTS}/nav-${name}.png` });
}

test.describe("desktop sidebar, expanded", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("a group opens and closes with its chevron; its pages are indented links", async ({ page }) => {
    await login(page);
    const purchasing = group(page, "Purchasing");
    await expect(purchasing).toHaveAttribute("aria-expanded", "false");
    await purchasing.click();
    await expect(purchasing).toHaveAttribute("aria-expanded", "true");
    await expect(purchasing).toHaveAttribute("data-state", "open"); // the chevron turns with it
    for (const name of ["Purchases", "New purchase", "Goods received (GRN)", "Suppliers", "Supplier balances"]) await expect(link(page, name)).toBeVisible();
    const parentBox = (await purchasing.boundingBox())!;
    const childBox = (await link(page, "Purchases").boundingBox())!;
    expect(childBox.x).toBeGreaterThan(parentBox.x + 12); // indented under its group
    await shot(page, "expanded-open");

    await purchasing.click();
    await expect(purchasing).toHaveAttribute("aria-expanded", "false");
    await expect(link(page, "Purchases")).toHaveCount(0);
  });

  test("opening a page by its address opens its group and marks its link and the group", async ({ page }) => {
    await login(page);
    await page.goto("/payments/receivables");
    await expect(group(page, "Shops")).toHaveAttribute("aria-expanded", "true");
    await expect(group(page, "Shops")).toHaveAttribute("data-active", "true");
    await expect(link(page, "Outstanding balances")).toHaveAttribute("aria-current", "page");
    await expect(group(page, "Payments")).toHaveAttribute("aria-expanded", "false"); // listed once, under Shops

    // Moving within the group keeps it open and moves the mark.
    await link(page, "Add shop").click();
    await expect(page).toHaveURL(/\/shops\/new$/);
    await expect(link(page, "Add shop")).toHaveAttribute("aria-current", "page");
    await expect(link(page, "Outstanding balances")).not.toHaveAttribute("aria-current", "page");

    // A group opened by hand stays open while moving to another group's page.
    await group(page, "Products").click();
    await link(page, "Categories").click();
    await expect(page).toHaveURL(/\/products\/categories$/);
    await expect(group(page, "Shops")).toHaveAttribute("aria-expanded", "true");
    await expect(group(page, "Products")).toHaveAttribute("data-active", "true");
    await expect(group(page, "Shops")).not.toHaveAttribute("data-active", "true");

    // A record page lights its list; a reload keeps it.
    await page.goto("/payments/pay-supplier");
    await page.reload();
    await expect(group(page, "Payments")).toHaveAttribute("aria-expanded", "true");
    await expect(link(page, "Supplier payments")).toHaveAttribute("aria-current", "page");
  });

  test("a report opens under its category's link", async ({ page }) => {
    await login(page);
    await page.goto("/reports/view?report=profit-by-batch");
    await expect(link(page, "Profit & loss")).toHaveAttribute("aria-current", "page");
    await link(page, "Sales reports").click();
    await expect(page).toHaveURL(/\/reports\/view\?report=sales-trend$/);
    await expect(link(page, "Sales reports")).toHaveAttribute("aria-current", "page");
    await expect(link(page, "Profit & loss")).not.toHaveAttribute("aria-current", "page");
  });
});

test.describe("desktop sidebar, collapsed", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("icons only, with tooltips; a group's icon opens its pages beside the rail; the choice is remembered", async ({ page }) => {
    await login(page);
    await page.getByRole("button", { name: "Collapse sidebar" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-nav", "collapsed");
    await expect.poll(async () => (await sidebar(page).boundingBox())!.width).toBeLessThan(80);
    await expect.poll(async () => (await page.getByRole("main").boundingBox())!.x).toBeLessThan(80); // the page widens with it
    await expect(sidebar(page).getByText("Purchasing", { exact: true })).toHaveCount(0); // no names, icons only

    await link(page, "Dashboard").hover();
    await expect(page.getByRole("tooltip", { name: "Dashboard" })).toBeVisible();

    await group(page, "Payments").click();
    const panel = page.getByRole("dialog");
    await expect(panel).toBeVisible();
    await expect(panel.getByRole("link")).toHaveCount(5); // overview, shop payments, supplier payments, adjustments, business balance (T130: no cashbook page)
    await shot(page, "collapsed-panel");
    await panel.getByRole("link", { name: "Business balance", exact: true }).click();
    await expect(page).toHaveURL(/\/payments\/business-balance$/);
    await expect(panel).toBeHidden(); // closes once a page is chosen
    await expect(group(page, "Payments")).toHaveAttribute("data-active", "true");

    // Escape closes the panel; the keyboard reaches it too.
    await group(page, "Products").focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toBeHidden();

    // Remembered on this device, applied before the first paint (no jump).
    await page.reload();
    expect(await page.evaluate(() => document.documentElement.dataset.nav)).toBe("collapsed");
    await expect(group(page, "Payments")).toHaveAttribute("data-active", "true");

    await page.getByRole("button", { name: "Expand sidebar" }).click();
    await expect(page.locator("html")).not.toHaveAttribute("data-nav", "collapsed");
    await expect(link(page, "Business balance")).toHaveAttribute("aria-current", "page"); // its group open, names back
    await expect.poll(async () => (await sidebar(page).boundingBox())!.width).toBeGreaterThan(240);
  });
});

test.describe("phone drawer", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("opens from the menu button, groups open inside it, choosing a page closes it", async ({ page }) => {
    await login(page);
    await expect(sidebar(page)).toBeHidden();
    await page.getByRole("button", { name: "Open navigation menu" }).click();
    const drawer = page.getByRole("dialog", { name: "Navigation" });
    await expect(drawer).toBeVisible();
    await drawer.getByRole("button", { name: "Sales", exact: true }).click();
    await shot(page, "phone-drawer");
    await drawer.getByRole("link", { name: "New delivery", exact: true }).click();
    await expect(page).toHaveURL(/\/deliveries\/new$/);
    await expect(drawer).toBeHidden();
    await expect(pageHeading(page, "Deliveries")).toBeVisible();

    // Reopened: the current page's group is open and its link marked.
    await page.getByRole("button", { name: "Open navigation menu" }).click();
    await expect(drawer.getByRole("button", { name: "Sales", exact: true })).toHaveAttribute("aria-expanded", "true");
    await expect(drawer.getByRole("link", { name: "New delivery", exact: true })).toHaveAttribute("aria-current", "page");
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

    // A tap on the dimmed page beside the drawer closes it.
    await page.mouse.click(370, 420);
    await expect(drawer).toBeHidden();
  });

  test("the desktop collapsed setting never squeezes the phone drawer", async ({ page }) => {
    await login(page);
    await page.evaluate(() => localStorage.setItem("sidebar", "collapsed"));
    await page.reload();
    await page.getByRole("button", { name: "Open navigation menu" }).click();
    const drawer = page.getByRole("dialog", { name: "Navigation" });
    await expect(drawer.getByRole("button", { name: "Purchasing", exact: true })).toBeVisible(); // names shown
    await expect(drawer.getByText("Purchasing", { exact: true })).toBeVisible();
  });
});

test("dark mode: the sidebar keeps its contrast (opt-in screenshots)", async ({ page }) => {
  test.skip(!process.env.E2E_SCREENSHOTS, "set E2E_SCREENSHOTS to capture screenshots");
  await page.setViewportSize({ width: 1440, height: 900 });
  await login(page);
  await page.evaluate((key) => localStorage.setItem(key, "dark"), THEME_KEY);
  await page.goto("/payments/receivables");
  await expect(link(page, "Outstanding balances")).toHaveAttribute("aria-current", "page");
  await shot(page, "dark-expanded");
  await page.getByRole("button", { name: "Collapse sidebar" }).click();
  await group(page, "Shops").click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await shot(page, "dark-collapsed-panel");
});
