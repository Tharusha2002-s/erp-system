import type { Locator, Page } from "@playwright/test";
import { queryOne, withTestDb } from "./fixtures/db";
import { expect, login, test } from "./helpers";

/**
 * Shop retail price carried from purchasing to deliveries, through the real
 * screens: entered on the purchase line, kept with each batch, shown on the
 * GRN, filled in on deliveries (with a fallback for batches that have none),
 * editable per delivery, optionally kept for future deliveries, and never
 * changing an issued invoice. Self-contained fixture.
 */

const v = <T extends { filter(o: { visible: boolean }): T }>(locator: T) => locator.filter({ visible: true });
const toast = (page: Page, text: string | RegExp) => page.locator("[data-sonner-toast]").filter({ hasText: text });
const ids: Record<string, string> = {};
const batch: Record<"withRetail" | "withoutRetail", string> = { withRetail: "", withoutRetail: "" };
let firstInvoice = "";

async function row<T extends Record<string, unknown>>(sql: string, params: unknown[] = []) {
  return (await queryOne<T>(sql, params))!;
}

function purchaseLine(page: Page) {
  const item = v(page.getByTestId("purchase-line")).filter({ hasText: /\d+\. Milk Powder RP\b/ });
  return {
    item,
    quantity: item.getByLabel(/^Quantity/),
    cost: item.getByLabel("Buying price / unit"),
    retail: item.getByLabel("Shop retail price"),
  };
}

async function newPurchase(page: Page) {
  await page.goto("/purchases/new");
  await v(page.getByRole("combobox", { name: "Supplier", exact: true })).selectOption({ label: "Retail Price Supplier" });
  await v(page.getByRole("combobox", { name: "Search products to add" })).fill("RP-MILK");
  await v(page.getByRole("option", { name: /^Milk Powder RP/ })).click();
  return purchaseLine(page);
}

async function newDelivery(page: Page): Promise<Locator> {
  await page.goto("/orders/new");
  await v(page.getByRole("combobox", { name: "Search shops" })).fill("Retail Price Shop");
  await v(page.getByRole("option", { name: /Retail Price Shop/ })).first().click();
  await v(page.getByRole("combobox", { name: "Search products" })).fill("RP-MILK");
  await v(page.getByRole("option", { name: /Milk Powder RP/ })).first().click();
  const group = v(page.getByTestId("delivery-product")).filter({ hasText: "Milk Powder RP" });
  await expect(group.getByTestId("delivery-batch").first()).toBeVisible();
  return group;
}

function batchRow(group: Locator, number: string) {
  const row = group.getByTestId("delivery-batch").filter({ hasText: number });
  return {
    row,
    tick: row.getByRole("checkbox", { name: new RegExp(`Take from batch ${number}\\b`) }),
    quantity: row.getByLabel(/^Quantity/),
    selling: row.getByLabel("Your price / unit"),
    retail: row.getByLabel("Shop retail price / unit"),
    keep: row.getByTestId("save-batch-prices").getByRole("checkbox"),
  };
}

async function confirmDelivery(page: Page): Promise<string> {
  await v(page.getByRole("button", { name: "Review order" })).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Save order" }).click();
  await expect(page).toHaveURL(/\/deliveries\/[0-9a-f-]{36}(\?|$)/, { timeout: 30_000 });
  return page.url().match(/deliveries\/([0-9a-f-]{36})/)![1];
}

test.describe.configure({ mode: "serial", timeout: 120_000 });

test.beforeAll(async () => {
  await withTestDb(async (client) => {
    const one = async (sql: string, params: unknown[] = []) => (await client.query<{ id: string }>(sql, params)).rows[0].id;
    const pcs = await one("SELECT id FROM units WHERE symbol = 'pcs'");
    ids.supplier = await one("INSERT INTO suppliers (id, name, updated_at) VALUES (gen_random_uuid(), 'Retail Price Supplier', now()) RETURNING id");
    ids.product = await one(
      "INSERT INTO products (id, product_name_en, product_name_si, sku, unit_id, updated_at) VALUES (gen_random_uuid(), 'Milk Powder RP', 'කිරි පිටි', 'RP-MILK', $1, now()) RETURNING id",
      [pcs],
    );
    ids.shop = await one("INSERT INTO shops (id, name, owner_name, phone, address, city, updated_at) VALUES (gen_random_uuid(), 'Retail Price Shop', 'Nimali Silva', '077 000 1111', '9 Lake Road', 'Kandy', now()) RETURNING id");
  });
});

test.describe("shop retail price from purchasing to deliveries", () => {
  test("the purchase saves the shop retail price with each batch; the next purchase offers it again", async ({ page }) => {
    await login(page);
    const p1 = await newPurchase(page);
    await p1.quantity.fill("10");
    await p1.cost.fill("2000");
    await expect(p1.item.getByLabel("Recommended selling price")).toHaveCount(0); // purchases carry no selling price
    await p1.retail.fill("2500");
    await page.getByRole("button", { name: "Place order" }).click();
    await expect(toast(page, "Order placed.")).toBeVisible();
    ids.p1 = page.url().split("/purchases/")[1].split("?")[0];
    await expect(v(page.getByTestId("purchase-line-retail"))).toHaveText("2,500.00");
    const first = await row<{ line: string; batch: string; status: string; number: string; selling: string }>(
      `SELECT l.recommended_retail_price::text AS line, b.recommended_retail_price::text AS batch, b.status::text AS status, b.batch_number AS number,
              b.recommended_unit_price::text AS selling
       FROM purchase_lines l JOIN stock_batches b ON b.purchase_line_id = l.id WHERE l.purchase_id = $1`,
      [ids.p1],
    );
    expect(first).toMatchObject({ line: "2500.00", batch: "2500.00", status: "PENDING_RECEIPT", selling: "0.00" });
    batch.withRetail = first.number;

    // The next purchase of the product starts with the last prices, retail included.
    const p2 = await newPurchase(page);
    await expect(p2.cost).toHaveValue("2000");
    await expect(p2.retail).toHaveValue("2500.00");
    await p2.quantity.fill("5");
    await p2.cost.fill("2100");
    await p2.retail.fill("2050"); // allowed, with a hint
    await expect(p2.item).toContainText("Below the buying price");
    await p2.retail.fill("abc");
    await page.getByRole("button", { name: "Place order" }).click();
    await expect(v(page.getByText("Enter a shop retail price of 0 or more (up to 2 decimals), or leave it empty."))).toBeVisible();
    // Left empty: like every batch bought before this feature.
    await p2.retail.fill("");
    await page.getByRole("button", { name: "Place order" }).click();
    await expect(toast(page, "Order placed.")).toBeVisible();
    ids.p2 = page.url().split("/purchases/")[1].split("?")[0];
    const second = await row<{ line: string | null; batch: string | null; number: string }>(
      `SELECT l.recommended_retail_price::text AS line, b.recommended_retail_price::text AS batch, b.batch_number AS number
       FROM purchase_lines l JOIN stock_batches b ON b.purchase_line_id = l.id WHERE l.purchase_id = $1`,
      [ids.p2],
    );
    expect(second).toMatchObject({ line: null, batch: null });
    batch.withoutRetail = second.number;
  });

  test("the GRN shows the batch's prices and receives the goods", async ({ page }) => {
    await login(page);
    for (const [purchase, qty, retail] of [
      [ids.p1, "10", "shop retail Rs. 2,500.00"],
      [ids.p2, "5", null],
    ] as const) {
      await page.goto(`/grn/new?purchase=${purchase}`);
      const line = v(page.getByTestId("grn-line")).filter({ hasText: /\d+\. Milk Powder RP\b/ });
      if (retail) await expect(line).toContainText(retail);
      else await expect(line).not.toContainText("shop retail");
      await line.getByLabel("Received now").fill(qty);
      await page.getByRole("button", { name: "Confirm GRN" }).click();
      await page.getByRole("alertdialog").getByRole("button", { name: "Confirm GRN" }).click();
      await expect(toast(page, "GRN confirmed.")).toBeVisible();
    }
  });

  test("deliveries fill in the shop retail price from the batch and our price from the last delivery; an edited retail price can be kept; issued invoices never change", async ({ page }) => {
    await login(page);
    let group = await newDelivery(page);
    let b1 = batchRow(group, batch.withRetail);
    await expect(b1.row).not.toContainText("selling");
    await expect(b1.row).toContainText("shop retail 2,500.00");
    await b1.tick.check();
    await expect(b1.selling).toHaveValue(""); // first delivery of the product: the owner types our price
    await expect(b1.retail).toHaveValue("2500.00");
    await expect(b1.row).toContainText("Saved with this batch");
    await b1.selling.fill("2200");
    await b1.quantity.fill("2");
    await expect(b1.row.getByTestId("allocation-shop-profit")).toHaveText("Rs. 600.00"); // 2 x (2,500 - 2,200)
    await expect(b1.row.getByTestId("save-batch-prices")).toHaveCount(0); // nothing changed

    // A batch without a retail price, before the product was ever delivered: the owner types it.
    const b2 = batchRow(group, batch.withoutRetail);
    await b2.tick.check();
    await expect(b2.selling).toHaveValue("");
    await expect(b2.retail).toHaveValue("");
    await expect(b2.row).toContainText("No retail price saved for this product yet: enter it");
    await b2.tick.uncheck();

    const d1 = await confirmDelivery(page);
    firstInvoice = d1;
    expect(await row(`SELECT distributor_unit_price::text AS selling, shop_retail_unit_price::text AS retail, shop_potential_profit::text AS margin FROM delivery_lines WHERE delivery_id = $1`, [d1])).toEqual({
      selling: "2200.00",
      retail: "2500.00",
      margin: "600.00",
    });

    // Now both prices of a batch without its own retail price come from the product's last delivery.
    group = await newDelivery(page);
    const old = batchRow(group, batch.withoutRetail);
    await old.tick.check();
    await expect(old.selling).toHaveValue("2200.00");
    await expect(old.retail).toHaveValue("2500.00");
    await expect(old.row).toContainText("From this product's last delivery");
    await old.tick.uncheck();

    // Prices changed: this delivery uses 2,600 and keeps it for future deliveries from the batch.
    b1 = batchRow(group, batch.withRetail);
    await b1.tick.check();
    await expect(b1.selling).toHaveValue("2200.00"); // our price from the last delivery
    await b1.quantity.fill("1");
    await b1.retail.fill("2600");
    await expect(b1.row.getByTestId("save-batch-prices")).toContainText(`future orders from batch ${batch.withRetail}`);
    await b1.keep.check();
    const d2 = await confirmDelivery(page);
    expect(await row("SELECT recommended_retail_price::text AS retail, recommended_unit_price::text AS selling FROM stock_batches WHERE batch_number = $1", [batch.withRetail])).toEqual({
      retail: "2600.00",
      selling: "0.00", // batches carry no selling price
    });
    expect(
      await row("SELECT count(*)::text AS n FROM audit_logs a JOIN stock_batches b ON b.id::text = a.entity_id WHERE b.batch_number = $1 AND a.action = 'batch.prices.update'", [batch.withRetail]),
    ).toEqual({ n: "1" });
    expect(await row("SELECT shop_retail_unit_price::text AS retail FROM delivery_lines WHERE delivery_id = $1", [d2])).toEqual({ retail: "2600.00" });
    // The earlier invoice keeps its own price.
    expect(await row("SELECT shop_retail_unit_price::text AS retail FROM delivery_lines WHERE delivery_id = $1", [d1])).toEqual({ retail: "2500.00" });

    // The next delivery starts with the new price.
    group = await newDelivery(page);
    b1 = batchRow(group, batch.withRetail);
    await b1.tick.check();
    await expect(b1.retail).toHaveValue("2600.00");
  });

  test("the batch page edits the shop retail price for future deliveries", async ({ page }) => {
    await login(page);
    const id = (await row<{ id: string }>("SELECT id FROM stock_batches WHERE batch_number = $1", [batch.withRetail])).id;
    await page.goto(`/inventory/batches/${id}`);
    await expect(v(page.getByTestId("batch-retail"))).toContainText("2,600.00");
    await expect(page.getByTestId("batch-recommended")).toHaveCount(0); // no selling price on batches
    await v(page.getByRole("button", { name: "Edit shop retail price" })).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByLabel(/Shop retail price/)).toHaveValue("2600.00");
    await expect(dialog.getByLabel(/selling price/i)).toHaveCount(0);
    await dialog.getByLabel(/Shop retail price/).fill("-5");
    await dialog.getByRole("button", { name: "Save price" }).click();
    await expect(dialog).toContainText("Enter a shop retail price of 0 or more (up to 2 decimals), or leave it empty.");
    await dialog.getByLabel(/Shop retail price/).fill("2700");
    await dialog.getByRole("button", { name: "Save price" }).click();
    await expect(toast(page, "Shop retail price saved.")).toBeVisible();
    await expect(v(page.getByTestId("batch-retail"))).toContainText("2,700.00");
    await expect(v(page.getByTestId("batch-cost"))).toContainText("2,000.00"); // buying price untouched
    // Issued invoices still untouched.
    expect(await row("SELECT shop_retail_unit_price::text AS retail FROM delivery_lines WHERE delivery_id = $1", [firstInvoice])).toEqual({ retail: "2500.00" });
  });

  test("the shop's receipt, confirmation and invoice show selling and retail prices, never buying costs", async ({ page }) => {
    await login(page);
    // T134: an order not yet delivered prints its order confirmation (the invoice page leads there);
    // batch numbers are printed on it, buying prices and costs never are.
    for (const path of ["receipt", "invoice", "confirmation"]) {
      const html = await (await page.request.get(`/deliveries/${firstInvoice}/${path}`)).text();
      // (The invoice page of an order not yet delivered only redirects to the confirmation.)
      if (path !== "invoice") {
        expect(html).toContain(batch.withRetail);
        expect(html).toContain("2,500.00");
        expect(html).toContain("2,200.00");
      }
      for (const secret of ["2000.0000", "2,000.00", batch.withoutRetail, "Retail Price Supplier", "cogs", "unitCost", "lineCost", "Gross profit"]) {
        expect(html, `${path} must not contain ${secret}`).not.toContain(secret);
      }
    }
  });
});
