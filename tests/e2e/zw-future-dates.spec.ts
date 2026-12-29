import type { Page } from "@playwright/test";
import { calendarDateIn } from "../../lib/time";
import { queryOne, withTestDb } from "./fixtures/db";
import { expect, login, test } from "./helpers";

/**
 * Future dates (T133, owner's request 29 Dec 2026): every date field and
 * date filter accepts past, today and future dates; nothing is capped at
 * today. The server accepts a future date (an order dated ahead is saved),
 * and a report period may end in the future.
 *
 * Only an order is created (then cancelled): future-dated money records would
 * fall outside the final audit's "all time up to today" report check.
 */

const v = <T extends { filter(o: { visible: boolean }): T }>(locator: T) => locator.filter({ visible: true });
const TODAY = calendarDateIn("Asia/Colombo");
const addDays = (day: string, n: number) => {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
};
const ids: Record<string, string> = {};

test.describe.configure({ mode: "serial", timeout: 120_000 });

test.beforeAll(async () => {
  await withTestDb(async (client) => {
    const one = async (sql: string, params: unknown[] = []) => (await client.query<{ id: string }>(sql, params)).rows[0].id;
    const pcs = await one("SELECT id FROM units WHERE symbol = 'pcs'");
    ids.shop = await one("INSERT INTO shops (id, name, city, updated_at) VALUES (gen_random_uuid(), 'Future Date Shop', 'Galle', now()) RETURNING id");
    await one("INSERT INTO products (id, product_name_en, sku, unit_id, updated_at) VALUES (gen_random_uuid(), 'Future Date Soap', 'FUT-SOAP', $1, now()) RETURNING id", [pcs]);
  });
});

/** Every visible date input on the page, with its max (null when there is none). */
async function dateMaxes(page: Page) {
  const inputs = v(page.locator('input[type="date"], input[type="datetime-local"]'));
  await expect(inputs.first()).toBeVisible();
  return inputs.evaluateAll((els) => els.map((el) => (el as HTMLInputElement).getAttribute("max")));
}

test.describe("future dates (T133)", () => {
  test("no date field or date filter is capped at today", async ({ page }) => {
    await login(page);
    for (const path of [
      "/purchases/new",
      "/deliveries/new",
      "/orders/new",
      "/expenses/new",
      "/payments/business-balance",
      "/expenses",
      "/purchases",
      "/deliveries",
      "/payments",
      "/payments/received",
      "/inventory/movements",
      "/reports/view?report=sales-trend",
    ]) {
      await page.goto(path);
      const maxes = await dateMaxes(page);
      expect(maxes.filter((m) => m !== null), path).toEqual([]);
    }
  });

  test("an order dated ten days ahead is accepted and saved with that date", async ({ page }) => {
    await login(page);
    const ahead = addDays(TODAY, 10);
    await page.goto(`/orders/new?shop=${ids.shop}`);
    await expect(v(page.getByTestId("order-shop"))).toContainText("Future Date Shop");
    await v(page.getByRole("combobox", { name: "Search products to order" })).fill("Future Date Soap");
    await v(page.getByRole("option", { name: /Future Date Soap/ })).first().click();
    const line = v(page.getByTestId("order-line")).filter({ hasText: "Future Date Soap" });
    await line.getByLabel(/^Quantity/).fill("3");
    await line.getByLabel("Selling price / unit").fill("120");
    await v(page.getByLabel("Order date")).fill(ahead);
    await v(page.getByRole("button", { name: "Review order" })).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Confirm order" }).click();
    await expect(page).toHaveURL(/\/orders\/[0-9a-f-]{36}(\?|$)/, { timeout: 30_000 });
    const id = page.url().match(/orders\/([0-9a-f-]{36})/)![1];
    const saved = await queryOne<{ day: string; status: string }>("SELECT order_date::text AS day, status::text AS status FROM shop_orders WHERE id = $1", [id]);
    expect(saved).toEqual({ day: ahead, status: "PENDING" });

    // Leave nothing pending behind.
    await v(page.getByRole("button", { name: "Cancel order" })).click();
    await page.getByRole("dialog").getByLabel("Reason").fill("Future date test");
    await page.getByRole("dialog").getByRole("button", { name: "Cancel order" }).click();
    await expect(page.locator("[data-sonner-toast]").filter({ hasText: /cancelled/ })).toBeVisible();
  });

  test("a report period may end in the future (it is no longer cut back to today)", async ({ page }) => {
    await login(page);
    const end = addDays(TODAY, 30);
    await page.goto(`/reports/view?report=sales-trend&period=custom&from=${TODAY}&to=${end}`);
    await expect(v(page.getByLabel("To date"))).toHaveValue(end);
  });
});
