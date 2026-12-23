import type { Page } from "@playwright/test";
import { cloudinaryImageExists, queryOne, withTestDb } from "./fixtures/db";
import { makePng } from "./fixtures/images";
import { expect, login, pageHeading, test } from "./helpers";

/**
 * Stage 4: products, categories, suppliers and shops. Runs after
 * dashboard.spec.ts, whose fixture provides records that are "in use"
 * (Soap / Rice / Biscuit, ABC Traders, Lanka Stores, Galle Mart).
 * Images go to the Cloudinary test folder, which the runner deletes.
 */

const BLUE_PNG = { name: "blue.png", mimeType: "image/png", buffer: makePng(64, 64, [40, 80, 220]) };
// ~1.1 MB of incompressible pixels, under the browser-resize threshold, so it is
// uploaded as-is: proves uploads above the 1 MB Server Action default work.
const LARGE_PNG = { name: "large.png", mimeType: "image/png", buffer: makePng(610, 610, [0, 0, 0], true) };
// A phone-camera-sized photo: resized in the browser before upload.
const CAMERA_PNG = { name: "camera.png", mimeType: "image/png", buffer: makePng(2400, 1800, [0, 0, 0], true) };

// Hidden preserved pages (React Activity) stay in the DOM: always pick the visible match.
const imageInput = (page: Page) => page.locator('input[type="file"][name="image"]').filter({ visible: true });
const toast = (page: Page, text: string) => page.locator("[data-sonner-toast]").filter({ hasText: text });

async function productId(page: Page): Promise<string> {
  await expect(page).toHaveURL(/\/products\/[0-9a-f-]{36}$/);
  return page.url().split("/products/")[1];
}

async function publicIdOf(id: string): Promise<string | null> {
  const row = await queryOne<{ cloudinary_public_id: string | null }>("SELECT cloudinary_public_id FROM products WHERE id = $1", [id]);
  return row?.cloudinary_public_id ?? null;
}

async function noHorizontalScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, "page should not scroll horizontally").toBeLessThanOrEqual(0);
}

// ------------------------------------------------------------- categories ---

test.describe("categories", () => {
  test("create, reject duplicates, deactivate and delete", async ({ page }) => {
    await login(page);
    await page.goto("/products/categories");
    await expect(pageHeading(page, "Products")).toBeVisible();
    await expect(page.getByText("No categories yet").filter({ visible: true })).toBeVisible();

    const create = async (name: string) => {
      await page.getByRole("button", { name: "New category" }).click();
      const dialog = page.getByRole("dialog");
      await dialog.getByLabel("Category name").filter({ visible: true }).fill(name);
      await dialog.getByRole("button", { name: "Create category" }).click();
      return dialog;
    };

    await create("Personal Care");
    await expect(toast(page, "Category created.")).toBeVisible();
    await expect(page.getByTestId("category-row").filter({ visible: true }).filter({ hasText: "Personal Care" })).toBeVisible();

    // Case-insensitive duplicate
    const dialog = await create("personal care");
    await expect(dialog.getByText("A category with this name already exists.").filter({ visible: true })).toBeVisible();
    await dialog.getByRole("button", { name: "Cancel" }).click();

    await create("Beverages");
    await expect(page.getByTestId("category-row").filter({ visible: true })).toHaveCount(2);

    // Deactivate then delete the unused one
    const beverages = page.getByTestId("category-row").filter({ visible: true }).filter({ hasText: "Beverages" });
    await beverages.getByRole("button", { name: "Deactivate Beverages" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Deactivate" }).click();
    await expect(beverages).toContainText("Inactive");

    await beverages.getByRole("button", { name: "Delete Beverages" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
    await expect(toast(page, "Category deleted.")).toBeVisible();
    await expect(page.getByTestId("category-row").filter({ visible: true })).toHaveCount(1);
  });
});

// --------------------------------------------------------------- products ---

test.describe("products", () => {
  test("server-side validation keeps the typed values", async ({ page }) => {
    await login(page);
    await page.goto("/products/new");
    await page.getByRole("button", { name: "Create product" }).click();
    await expect(page.getByText("English name is required.").filter({ visible: true })).toBeVisible();

    await page.getByLabel("English name").filter({ visible: true }).fill("Validation Test");
    await page.getByLabel("Product code / SKU").filter({ visible: true }).fill("BAD CODE");
    await page.getByLabel("Minimum stock").filter({ visible: true }).fill("1.5"); // Piece = whole numbers only
    await page.getByRole("button", { name: "Create product" }).click();
    await expect(page.getByText("Use letters, numbers and . _ - / only (no spaces).").filter({ visible: true })).toBeVisible();

    await page.getByLabel("Product code / SKU").filter({ visible: true }).fill("VALID-1");
    await page.getByRole("button", { name: "Create product" }).click();
    await expect(page.getByText("This unit only allows whole numbers.").filter({ visible: true })).toBeVisible();
    // Nothing the owner typed was lost
    await expect(page.getByLabel("English name").filter({ visible: true })).toHaveValue("Validation Test");
    await expect(page.getByLabel("Minimum stock").filter({ visible: true })).toHaveValue("1.5");
    expect(await queryOne("SELECT 1 FROM products WHERE product_name_en = 'Validation Test'")).toBeUndefined();
  });

  test("rejects files that aren't real images, and oversized files", async ({ page }) => {
    await login(page);
    await page.goto("/products/new");
    await page.getByLabel("English name").filter({ visible: true }).fill("Image Check");
    // Named .png but contains text: passes the browser check, rejected by the server's content check.
    await imageInput(page).setInputFiles({ name: "fake.png", mimeType: "image/png", buffer: Buffer.from("not really an image") });
    await page.getByRole("button", { name: "Create product" }).click();
    await expect(page.getByText("Use a JPEG, PNG or WebP image.").filter({ visible: true })).toBeVisible();

    await imageInput(page).setInputFiles({ name: "huge.png", mimeType: "image/png", buffer: Buffer.alloc(5 * 1024 * 1024 + 1) });
    await expect(page.getByText("Image must be 5 MB or smaller.").filter({ visible: true })).toBeVisible();
    expect(await queryOne("SELECT 1 FROM products WHERE product_name_en = 'Image Check'")).toBeUndefined();
  });

  test("large camera photos are resized in the browser before upload", async ({ page }) => {
    await login(page);
    await page.goto("/products/new");
    await imageInput(page).setInputFiles(CAMERA_PNG); // 2400x1800, ~12 MB
    await expect(page.getByTestId("image-note").filter({ visible: true })).toContainText("Resized for upload");
    const size = await imageInput(page).evaluate((input: HTMLInputElement) => {
      const file = input.files?.[0];
      return file ? { type: file.type, bytes: file.size } : null;
    });
    expect(size?.type).toBe("image/jpeg");
    expect(size!.bytes).toBeLessThan(5 * 1024 * 1024);
    await expect(page.getByText("Image must be 5 MB or smaller.").filter({ visible: true })).toHaveCount(0);
  });

  test("create with Sinhala name, category and a large image", async ({ page }) => {
    test.setTimeout(150_000); // the upload crosses a slow link in this environment (~80 KB/s)
    await login(page);
    await page.goto("/products/new");
    await page.getByLabel("English name").filter({ visible: true }).fill("Sunlight Soap");
    await page.getByLabel("Sinhala name").filter({ visible: true }).fill("සන්ලයිට් සබන්");
    await page.getByLabel("Product code / SKU").filter({ visible: true }).fill("sunlight-100"); // saved upper-case
    await page.getByLabel("Category").filter({ visible: true }).selectOption({ label: "Personal Care" });
    await page.getByLabel("Description").filter({ visible: true }).fill("Laundry soap bar, 100 g");
    await page.getByLabel("Minimum stock").filter({ visible: true }).fill("12");
    await imageInput(page).setInputFiles(LARGE_PNG);
    await expect(page.getByTestId("image-preview").filter({ visible: true })).toBeVisible();
    await page.getByRole("button", { name: "Create product" }).click();

    await expect(page).toHaveURL(/\/products\/[0-9a-f-]{36}$/, { timeout: 120_000 });
    const id = await productId(page);
    await expect(toast(page, "Product created.")).toBeVisible();
    await expect(page.getByRole("heading", { level: 2, name: "Sunlight Soap" })).toBeVisible();
    await expect(page.getByTestId("product-name-si").filter({ visible: true })).toHaveText("සන්ලයිට් සබන්");
    await expect(page.getByText("SUNLIGHT-100").filter({ visible: true })).toBeVisible();

    // Stored in PostgreSQL exactly; image in Cloudinary under the configured folder.
    const row = await queryOne<Record<string, string>>(
      "SELECT product_name_si, sku, image_url, cloudinary_public_id, minimum_stock::text AS min FROM products WHERE id = $1",
      [id],
    );
    expect(row).toMatchObject({ product_name_si: "සන්ලයිට් සබන්", sku: "SUNLIGHT-100", min: "12.000" });
    expect(row!.image_url).toMatch(/^https:\/\/res\.cloudinary\.com\/.+\/image\/upload\//);
    expect(row!.cloudinary_public_id).toMatch(/^retail-distribution\/e2e-tests\/products\//);
    expect(await cloudinaryImageExists(row!.cloudinary_public_id)).toBe(true);
    await expect(page.getByTestId("product-photo").filter({ visible: true }).locator("img")).toHaveAttribute("src", /res\.cloudinary\.com/);

    const audit = await queryOne("SELECT 1 FROM audit_logs WHERE action = 'product.create' AND entity_id = $1", [id]);
    expect(audit, "audit log entry").toBeDefined();
  });

  test("duplicate product codes are rejected regardless of case", async ({ page }) => {
    await login(page);
    await page.goto("/products/new");
    await page.getByLabel("English name").filter({ visible: true }).fill("Duplicate Code");
    await page.getByLabel("Product code / SKU").filter({ visible: true }).fill("Sunlight-100");
    await page.getByRole("button", { name: "Create product" }).click();
    await expect(page.getByText("Another product already uses this code.").filter({ visible: true })).toBeVisible();
  });

  test("search by English, Sinhala and code; filter by category and status", async ({ page }) => {
    await login(page);
    await page.goto("/products");
    const rows = page.getByTestId("product-row").filter({ visible: true });
    const search = page.getByRole("searchbox", { name: "Search products" });

    await search.fill("sunlight");
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText("Sunlight Soap");

    await search.fill("සන්ලයිට්");
    await expect(rows).toHaveCount(1);
    await expect(page).toHaveURL(/q=/);

    await search.fill("සබන්"); // matches "සබන්" (Soap) and "සන්ලයිට් සබන්"
    await expect(rows).toHaveCount(2);

    await search.fill("BISC001");
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText("Biscuit");

    // Clear, then immediately filter (before the previous navigation lands):
    // the cleared search must not come back.
    await page.getByRole("button", { name: "Clear filters" }).click();
    await page.getByLabel("Filter by category").filter({ visible: true }).selectOption({ label: "Personal Care" });
    await expect(page).toHaveURL(/category=[0-9a-f-]{36}$/);
    await expect(search).toHaveValue("");
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText("Sunlight Soap");
    await page.getByLabel("Filter by category").filter({ visible: true }).selectOption({ label: "No category" });
    await expect(page).toHaveURL(/category=none$/);
    await expect(rows.filter({ hasText: "Soap" }).first()).toBeVisible();
    await expect(rows.filter({ hasText: "Sunlight" })).toHaveCount(0);

    await page.goto("/products/categories");
    await expect(page.getByTestId("category-row").filter({ visible: true }).filter({ hasText: "Personal Care" }).getByTestId("category-product-count").filter({ visible: true })).toHaveText("1");
  });

  test("replace and remove the image; old Cloudinary images are deleted", async ({ page }) => {
    await login(page);
    await page.goto("/products?q=sunlight");
    await page.getByRole("link", { name: "Sunlight Soap", exact: true }).click();
    const id = await productId(page);
    const original = await publicIdOf(id);
    expect(original).toBeTruthy();

    await page.getByRole("link", { name: "Edit" }).click();
    await imageInput(page).setInputFiles(BLUE_PNG);
    await page.getByRole("button", { name: "Save changes" }).click();
    // The redirect happens only after the DB update and the Cloudinary delete.
    await expect(page).toHaveURL(new RegExp(`/products/${id}$`), { timeout: 60_000 });
    const replaced = await publicIdOf(id);
    expect(replaced).toBeTruthy();
    expect(replaced).not.toBe(original);
    expect(await cloudinaryImageExists(replaced!)).toBe(true);
    expect(await cloudinaryImageExists(original!)).toBe(false);

    await page.getByRole("link", { name: "Edit" }).click();
    await page.getByRole("button", { name: "Remove image" }).click();
    await expect(page.getByText("The current image will be removed when you save.").filter({ visible: true })).toBeVisible();
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page).toHaveURL(new RegExp(`/products/${id}$`), { timeout: 60_000 });
    expect(await publicIdOf(id)).toBeNull();
    expect(await cloudinaryImageExists(replaced!)).toBe(false);
    await expect(page.getByTestId("product-photo").filter({ visible: true }).getByRole("img", { name: /no image/ })).toBeVisible();
  });

  test("editing names never changes past invoices; used products are protected", async ({ page }) => {
    await login(page);
    await page.goto("/products?q=SOAP001");
    await page.getByRole("link", { name: "Soap", exact: true }).click();
    const id = await productId(page);

    // In use (fixture batches and deliveries): delete is blocked with a reason.
    await expect(page.getByRole("button", { name: "Delete" })).toBeDisabled();
    await expect(page.getByText("Used in purchases, stock or deliveries, so it can't be deleted.").filter({ visible: true })).toBeVisible();

    await page.getByRole("link", { name: "Edit" }).click();
    await expect(page.getByLabel("Unit of measurement").filter({ visible: true })).toBeDisabled();
    await page.getByLabel("Sinhala name").filter({ visible: true }).fill("සබන් කැට");
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByTestId("product-name-si").filter({ visible: true })).toHaveText("සබන් කැට");

    const snapshots = await withTestDb(async (client) =>
      (await client.query<{ name: string }>("SELECT DISTINCT invoice_display_name_snapshot AS name FROM delivery_lines WHERE product_id = $1", [id])).rows,
    );
    expect(snapshots).toEqual([{ name: "සබන්" }]); // historical invoices unchanged (SRS 5.4)
  });

  test("deactivate, filter by status, and delete an unused product", async ({ page }) => {
    await login(page);
    await page.goto("/products?q=sunlight");
    await page.getByRole("link", { name: "Sunlight Soap", exact: true }).click();
    const id = await productId(page);

    await page.getByRole("button", { name: "Deactivate" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Deactivate" }).click();
    await expect(toast(page, "Product deactivated.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Activate" })).toBeVisible();

    await page.goto("/products?status=inactive");
    await expect(page.getByTestId("product-row").filter({ visible: true })).toHaveCount(1);
    await expect(page.getByTestId("product-row").filter({ visible: true })).toContainText("Inactive");

    await page.goto(`/products/${id}`);
    await page.getByRole("button", { name: "Delete" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
    await expect(page).toHaveURL(/\/products$/);
    await expect(toast(page, "Product deleted.")).toBeVisible();
    expect(await queryOne("SELECT 1 FROM products WHERE id = $1", [id])).toBeUndefined();
    expect(await queryOne("SELECT 1 FROM audit_logs WHERE action = 'product.delete' AND entity_id = $1", [id])).toBeDefined();
  });

  test("pagination and sorting", async ({ page }) => {
    await withTestDb(async (client) => {
      const unit = (await client.query<{ id: string }>("SELECT id FROM units WHERE symbol = 'pcs'")).rows[0].id;
      for (let n = 1; n <= 25; n++) {
        await client.query(
          "INSERT INTO products (id, product_name_en, sku, unit_id, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, now())",
          [`Bulk Item ${String(n).padStart(2, "0")}`, `BULK-${String(n).padStart(2, "0")}`, unit],
        );
      }
    });
    await login(page);
    await page.goto("/products?q=Bulk");
    await expect(page.getByTestId("list-range").filter({ visible: true })).toHaveText("Showing 1–20 of 25 products");
    await expect(page.getByTestId("product-row").filter({ visible: true }).first()).toContainText("Bulk Item 01");

    await page.getByRole("link", { name: "Next" }).click();
    await expect(page.getByTestId("list-range").filter({ visible: true })).toHaveText("Showing 21–25 of 25 products");
    await expect(page.getByTestId("product-row").filter({ visible: true })).toHaveCount(5);

    await page.getByRole("columnheader", { name: "Product" }).getByRole("link").click(); // name sort -> descending
    await expect(page).toHaveURL(/sort=name&dir=desc/);
    await expect(page.getByTestId("list-range").filter({ visible: true })).toHaveText("Showing 1–20 of 25 products");
    await expect(page.getByTestId("product-row").filter({ visible: true }).first()).toContainText("Bulk Item 25");

    await page.getByLabel("Sort by").filter({ visible: true }).selectOption({ label: "Code (A–Z)" });
    await expect(page.getByTestId("product-row").filter({ visible: true }).first()).toContainText("BULK-01");
  });
});

// -------------------------------------------------------------- suppliers ---

test.describe("suppliers", () => {
  test("create with validation, edit, search and filter", async ({ page }) => {
    await login(page);
    await page.goto("/suppliers/new");
    await page.getByLabel("Supplier name").filter({ visible: true }).fill("Ceylon Foods (Pvt) Ltd");
    await page.getByLabel("Email").filter({ visible: true }).fill("not-an-email");
    await page.getByLabel("Phone").filter({ visible: true }).fill("12");
    await page.getByRole("button", { name: "Create supplier" }).click();
    await expect(page.getByText("Enter a valid email address.").filter({ visible: true })).toBeVisible();
    await expect(page.getByText("Enter a valid phone number (7-15 digits).").filter({ visible: true })).toBeVisible();

    await page.getByLabel("Email").filter({ visible: true }).fill("Orders@CeylonFoods.LK");
    await page.getByLabel("Phone").filter({ visible: true }).fill("011 234 5678");
    await page.getByLabel("Contact person").filter({ visible: true }).fill("Nimal Perera");
    await page.getByLabel("Business registration number").filter({ visible: true }).fill("PV 12345");
    await page.getByLabel("Address").filter({ visible: true }).fill("12 Main Street\nColombo 03");
    await page.getByRole("button", { name: "Create supplier" }).click();

    await expect(page).toHaveURL(/\/suppliers\/[0-9a-f-]{36}$/);
    await expect(toast(page, "Supplier created.")).toBeVisible();
    await expect(page.getByText("orders@ceylonfoods.lk").filter({ visible: true })).toBeVisible(); // stored lower-case
    await expect(page.getByText("PV 12345").filter({ visible: true })).toBeVisible();
    await expect(page.getByTestId("supplier-outstanding").filter({ visible: true })).toHaveText("Rs. 0.00");

    await page.getByRole("link", { name: "Edit" }).click();
    await page.getByLabel("Contact person").filter({ visible: true }).fill("Kamal Silva");
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(toast(page, "Supplier saved.")).toBeVisible();
    await expect(page.getByText("Kamal Silva").filter({ visible: true })).toBeVisible();

    await page.goto("/suppliers");
    await page.getByRole("searchbox", { name: "Search suppliers" }).fill("kamal");
    await expect(page.getByTestId("supplier-row").filter({ visible: true })).toHaveCount(1);
    await expect(page.getByTestId("supplier-row").filter({ visible: true })).toContainText("Ceylon Foods");
    await page.getByRole("searchbox", { name: "Search suppliers" }).fill("234 5678");
    await expect(page.getByTestId("supplier-row").filter({ visible: true })).toHaveCount(1);
  });

  test("suppliers with purchases show payables and can't be deleted", async ({ page }) => {
    await login(page);
    await page.goto("/suppliers?q=ABC");
    await expect(page.getByTestId("supplier-row").filter({ visible: true })).toContainText("Rs. 4,500.00");
    await page.getByRole("link", { name: "ABC Traders", exact: true }).click();
    await expect(page.getByTestId("supplier-outstanding").filter({ visible: true })).toHaveText("Rs. 4,500.00");
    await expect(page.getByTestId("supplier-purchases").filter({ visible: true }).locator("li")).toHaveCount(2);
    await expect(page.getByRole("button", { name: "Delete" })).toBeDisabled();
  });

  test("deactivate, filter and delete an unused supplier", async ({ page }) => {
    await login(page);
    await page.goto("/suppliers?q=Ceylon");
    await page.getByRole("link", { name: "Ceylon Foods (Pvt) Ltd", exact: true }).click();
    await page.getByRole("button", { name: "Deactivate" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Deactivate" }).click();
    await expect(toast(page, "Supplier deactivated.")).toBeVisible();

    await page.goto("/suppliers?status=inactive");
    await expect(page.getByTestId("supplier-row").filter({ visible: true })).toHaveCount(1);
    await page.getByRole("link", { name: "Ceylon Foods (Pvt) Ltd", exact: true }).click();
    await page.getByRole("button", { name: "Delete" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
    await expect(page).toHaveURL(/\/suppliers$/);
    await expect(toast(page, "Supplier deleted.")).toBeVisible();
  });
});

// ------------------------------------------------------------------ shops ---

test.describe("shops", () => {
  test("create, edit, search and filter by city", async ({ page }) => {
    await login(page);
    await page.goto("/shops/new");
    await page.getByRole("button", { name: "Create shop" }).click();
    await expect(page.getByText("Shop name is required.").filter({ visible: true })).toBeVisible();

    await page.getByLabel("Shop name").filter({ visible: true }).fill("Sarath Stores");
    await page.getByLabel("Owner / contact person").filter({ visible: true }).fill("Sarath Kumara");
    await page.getByLabel("Phone").filter({ visible: true }).fill("+94 77 123 4567");
    await page.getByLabel("Email").filter({ visible: true }).fill("sarath@example.lk");
    await page.getByLabel("City / town").filter({ visible: true }).fill("Kandy");
    await page.getByRole("button", { name: "Create shop" }).click();
    await expect(page).toHaveURL(/\/shops\/[0-9a-f-]{36}$/);
    await expect(toast(page, "Shop created.")).toBeVisible();
    await expect(page.getByTestId("shop-outstanding").filter({ visible: true })).toHaveText("Rs. 0.00");

    await page.getByRole("link", { name: "Edit" }).click();
    await page.getByLabel("Address").filter({ visible: true }).fill("45 Peradeniya Road");
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByText("45 Peradeniya Road").filter({ visible: true })).toBeVisible();

    await page.goto("/shops");
    await page.getByLabel("Filter by city").filter({ visible: true }).selectOption("Kandy");
    await expect(page.getByTestId("shop-row").filter({ visible: true })).toHaveCount(1);
    await expect(page.getByTestId("shop-row").filter({ visible: true })).toContainText("Sarath Stores");
    await page.getByRole("button", { name: "Clear filters" }).click();
    await page.getByRole("searchbox", { name: "Search shops" }).fill("sarath kumara");
    await expect(page.getByTestId("shop-row").filter({ visible: true })).toHaveCount(1);
  });

  test("shops with invoices show their balance and history and can't be deleted", async ({ page }) => {
    await login(page);
    await page.goto("/shops?q=Lanka");
    await expect(page.getByTestId("shop-row").filter({ visible: true })).toContainText("Rs. 1,200.00");
    await page.getByRole("link", { name: "Lanka Stores", exact: true }).click();
    await expect(page.getByTestId("shop-outstanding").filter({ visible: true })).toHaveText("Rs. 1,200.00");
    await expect(page.getByTestId("shop-invoices").filter({ visible: true })).toContainText("INV-TEST-0001");
    await expect(page.getByTestId("shop-invoices").filter({ visible: true })).toContainText("Voided"); // INV-TEST-0003
    await expect(page.getByRole("button", { name: "Delete" })).toBeDisabled();

    await page.getByRole("button", { name: "Deactivate", exact: true }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Deactivate", exact: true }).click();
    await expect(toast(page, "Shop deactivated.")).toBeVisible();
    await page.getByRole("button", { name: "Activate", exact: true }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Activate", exact: true }).click();
    await expect(toast(page, "Shop activated.")).toBeVisible();
  });
});

// ------------------------------------------------------- auth & layout ---

test.describe("protection and layout", () => {
  test("new master-data pages require login", async ({ page }) => {
    for (const path of ["/products/new", "/products/categories", "/suppliers/new", "/shops/new"]) {
      await page.goto(path);
      await expect(page).toHaveURL(`/login?next=${encodeURIComponent(path)}`);
    }
  });

  test("a save after the session ends is rejected by the server", async ({ page, context }) => {
    await login(page);
    await page.goto("/shops/new");
    await page.getByLabel("Shop name").filter({ visible: true }).fill("Should Not Save");
    await context.clearCookies(); // session gone (e.g. signed out elsewhere)
    await page.getByRole("button", { name: "Create shop" }).click();
    await expect(page).toHaveURL(/\/login/);
    expect(await queryOne("SELECT 1 FROM shops WHERE name = 'Should Not Save'")).toBeUndefined();
  });

  test("lists and forms fit on a phone", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await login(page);
    for (const path of ["/products", "/products/categories", "/products/new", "/suppliers", "/suppliers/new", "/shops", "/shops/new"]) {
      await page.goto(path);
      await expect(page.getByRole("main")).toBeVisible();
      await noHorizontalScroll(page);
    }
    await page.goto("/products?q=Soap");
    await expect(page.getByRole("main").getByRole("link", { name: /Soap/ }).first()).toBeVisible(); // card list on phones
  });
});

// Opt-in visual review: E2E_SCREENSHOTS=<folder> npm run test:e2e
test.describe("visual review", () => {
  test.skip(!process.env.E2E_SCREENSHOTS, "set E2E_SCREENSHOTS to capture screenshots");

  test("capture master-data pages", async ({ page }) => {
    const dir = process.env.E2E_SCREENSHOTS!;
    const shot = async (name: string) => {
      await page.waitForLoadState("networkidle");
      await expect(page.locator('[aria-busy="true"]').filter({ visible: true })).toHaveCount(0); // streamed content in
      await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true });
    };
    await login(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/products");
    await shot("products-list");
    await page.goto("/products?q=SOAP001");
    await page.getByRole("link", { name: "Soap", exact: true }).click();
    await expect(page).toHaveURL(/\/products\/[0-9a-f-]{36}$/);
    await shot("product-detail");
    await page.getByRole("link", { name: "Edit" }).click();
    await expect(page.getByRole("heading", { name: "Edit product" })).toBeVisible();
    await shot("product-edit");
    await page.goto("/products/categories");
    await shot("categories");
    await page.goto("/suppliers?q=ABC");
    await page.getByRole("link", { name: "ABC Traders", exact: true }).click();
    await shot("supplier-detail");
    await page.goto("/shops");
    await shot("shops-list");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/products");
    await shot("mobile-products");
    await page.goto("/products/new");
    await shot("mobile-product-new");
  });
});
