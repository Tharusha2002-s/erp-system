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
 * Only an order is created (then cancelled, T134: an order is a sale):
 * future-dated money records would fall outside the final audit's "all time
 * up to today" report check.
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
    const owner = await one("SELECT id FROM users LIMIT 1");
    ids.shop = await one("INSERT INTO shops (id, name, city, updated_at) VALUES (gen_random_uuid(), 'Future Date Shop', 'Galle', now()) RETURNING id");
    const product = await one("INSERT INTO products (id, product_name_en, sku, unit_id, updated_at) VALUES (gen_random_uuid(), 'Future Date Soap', 'FUT-SOAP', $1, now()) RETURNING id", [pcs]);
    // Received stock (an order takes it from a batch), as the GRN workflow writes it.
    const supplier = await one("INSERT INTO suppliers (id, name, updated_at) VALUES (gen_random_uuid(), 'Future Date Supplier', now()) RETURNING id");
    const purchase = await one(
      "INSERT INTO purchases (id, purchase_number, supplier_id, purchase_date, total_amount, status, payment_status, created_by_id, updated_at) VALUES (gen_random_uuid(), 'PUR-FUT-0001', $1, CURRENT_DATE - 2, 1000, 'RECEIVED', 'UNPAID', $2, now()) RETURNING id",
      [supplier, owner],
    );
    const grn = await one(
      "INSERT INTO goods_received_notes (id, grn_number, purchase_id, supplier_id, received_at, received_by_id, status, confirmed_at, updated_at) VALUES (gen_random_uuid(), 'GRN-FUT-0001', $1, $2, now() - interval '1 day', $3, 'CONFIRMED', now() - interval '1 day', now()) RETURNING id",
      [purchase, supplier, owner],
    );
    const purchaseLine = await one(
      "INSERT INTO purchase_lines (id, purchase_id, line_no, product_id, quantity, received_quantity, unit_cost, recommended_unit_price, line_total, product_name_en_snapshot, unit_name_snapshot) VALUES (gen_random_uuid(), $1, 1, $2, 10, 10, 100, 0, 1000, 'Future Date Soap', 'Piece') RETURNING id",
      [purchase, product],
    );
    const batch = await one(
      "INSERT INTO stock_batches (id, batch_number, purchase_line_id, product_id, supplier_id, unit_cost, recommended_unit_price, recommended_retail_price, initial_quantity, remaining_quantity, status, first_received_at, updated_at) VALUES (gen_random_uuid(), 'B-FUT-001', $1, $2, $3, 100, 0, 150, 10, 10, 'ACTIVE', now() - interval '1 day', now()) RETURNING id",
      [purchaseLine, product, supplier],
    );
    const grnLine = await one(
      "INSERT INTO grn_lines (id, grn_id, line_no, purchase_line_id, batch_id, product_id, product_name_en_snapshot, unit_name_snapshot, quantity_expected, quantity_received, quantity_accepted, unit_cost, accepted_value) VALUES (gen_random_uuid(), $1, 1, $2, $3, $4, 'Future Date Soap', 'Piece', 10, 10, 10, 100, 1000) RETURNING id",
      [grn, purchaseLine, batch, product],
    );
    await client.query(
      "INSERT INTO stock_movements (id, batch_id, product_id, movement_type, quantity_change, balance_after, movement_date, grn_line_id, reason, created_by_id) VALUES (gen_random_uuid(), $1, $2, 'GRN_RECEIPT', 10, 10, ((now() - interval '1 day') AT TIME ZONE 'Asia/Colombo')::date, $3, 'fixture receipt', $4)",
      [batch, product, grnLine, owner],
    );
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
      "/orders/new",
      "/orders",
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
    await expect(v(page.getByTestId("delivery-shop"))).toContainText("Future Date Shop");
    await v(page.getByRole("combobox", { name: "Search products" })).fill("Future Date Soap");
    await v(page.getByRole("option", { name: /Future Date Soap/ })).first().click();
    const batch = v(page.getByTestId("delivery-batch")).filter({ hasText: "B-FUT-001" });
    await batch.getByRole("checkbox", { name: /Take from batch B-FUT-001\b/ }).check();
    await batch.getByLabel(/^Quantity/).fill("3");
    await batch.getByLabel("Your price / unit").fill("120");
    await batch.getByLabel("Shop retail price / unit").fill("150");
    await v(page.getByLabel("Order date")).fill(ahead);
    await v(page.getByRole("button", { name: "Review order" })).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Save order" }).click();
    await expect(page).toHaveURL(/\/deliveries\/[0-9a-f-]{36}(\?|$)/, { timeout: 30_000 });
    const id = page.url().match(/deliveries\/([0-9a-f-]{36})/)![1];
    const saved = await queryOne<{ day: string; status: string }>("SELECT delivery_date::text AS day, fulfilment_status::text AS status FROM deliveries WHERE id = $1", [id]);
    expect(saved).toEqual({ day: ahead, status: "PENDING_DELIVERY" });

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
