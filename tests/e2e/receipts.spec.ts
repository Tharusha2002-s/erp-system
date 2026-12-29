import type { Page } from "@playwright/test";
import { readFileSync, writeFileSync } from "node:fs";
import { strFromU8, unzipSync } from "fflate";
import { formatMoney } from "../../lib/format";
import { rasterJob } from "../../lib/printing/escpos";
import { RAWBT_FEED_LINES, bytesToBase64, rawbtRoute } from "../../lib/printing/rawbt";
import { calendarDateIn } from "../../lib/time";
import { queryOne, withTestDb } from "./fixtures/db";
import { makePng } from "./fixtures/images";
import { expect, login, test } from "./helpers";
import { crc32, deflateSync } from "node:zlib";

/**
 * Shop receipt for the 58 / 80 mm thermal printer (owner's design), the
 * business profile it prints, and Excel export of reports. Bluetooth printing
 * is exercised end to end against a simulated BLE printer that records the
 * ESC/POS bytes it receives.
 */

/** The 1-bit image inside a receipt PDF (lib/printing/receipt-pdf.ts). */
function pdfImage(pdf: Buffer) {
  const text = pdf.toString("latin1");
  const m = /\/Width (\d+) \/Height (\d+) [^>]*\/Length (\d+) >>\nstream\n/.exec(text)!;
  const start = m.index + m[0].length;
  return { width: Number(m[1]), height: Number(m[2]), bits: pdf.subarray(start, start + Number(m[3])) };
}

/** Screenshots only: the GS v 0 bands of an ESC/POS job as a black-and-white PNG (what the printer burns). */
function rasterPng(job: Buffer): Buffer {
  const rows: Buffer[] = [];
  let width = 0;
  for (let i = 0; i + 8 <= job.length; ) {
    if (job[i] === 0x1d && job[i + 1] === 0x76 && job[i + 2] === 0x30) {
      const bytes = job[i + 4] + job[i + 5] * 256;
      const height = job[i + 6] + job[i + 7] * 256;
      width = bytes * 8;
      for (let r = 0; r < height; r++) rows.push(Buffer.concat([Buffer.from([0]), Buffer.from(job.subarray(i + 8 + r * bytes, i + 8 + (r + 1) * bytes).map((b) => ~b & 0xff))]));
      i += 8 + bytes * height;
    } else i++;
  }
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body) >>> 0, body.length + 4);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(rows.length, 4);
  header[8] = 1; // 1 bit per pixel, greyscale
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header), chunk("IDAT", deflateSync(Buffer.concat(rows))), chunk("IEND", Buffer.alloc(0))]);
}

const v = <T extends { filter(o: { visible: boolean }): T }>(locator: T) => locator.filter({ visible: true });
const toast = (page: Page, text: string | RegExp) => page.locator("[data-sonner-toast]").filter({ hasText: text });
const ids: Record<string, string> = {};
const ANDROID_CHROME = "Mozilla/5.0 (Linux; Android 14; SM-A145F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
const TODAY = calendarDateIn("Asia/Colombo");
const [Y, M, D] = TODAY.split("-");

test.describe.configure({ mode: "serial", timeout: 120_000 });

test.beforeAll(async () => {
  await withTestDb(async (client) => {
    const one = async (sql: string, params: unknown[] = []) => (await client.query<{ id: string }>(sql, params)).rows[0].id;
    const owner = await one("SELECT id FROM users LIMIT 1");
    const pcs = await one("SELECT id FROM units WHERE symbol = 'pcs'");
    const kg = await one("SELECT id FROM units WHERE symbol = 'kg'");
    const supplier = await one("INSERT INTO suppliers (id, name, updated_at) VALUES (gen_random_uuid(), 'Receipt Test Supplier', now()) RETURNING id");
    const oil = await one("INSERT INTO products (id, product_name_en, product_name_si, sku, unit_id, updated_at) VALUES (gen_random_uuid(), 'Coconut Oil', 'පොල් තෙල්', 'RCP-OIL', $1, now()) RETURNING id", [pcs]);
    const dhal = await one("INSERT INTO products (id, product_name_en, sku, unit_id, updated_at) VALUES (gen_random_uuid(), 'Mysore Dhal', 'RCP-DHL', $1, now()) RETURNING id", [kg]);
    const purchase = await one(
      "INSERT INTO purchases (id, purchase_number, supplier_id, purchase_date, total_amount, status, payment_status, created_by_id, updated_at) VALUES (gen_random_uuid(), 'PUR-RCP-0001', $1, CURRENT_DATE - 3, 14700, 'RECEIVED', 'UNPAID', $2, now()) RETURNING id",
      [supplier, owner],
    );
    // 20 of each bought (20 x 401.25 = 8,025.00; 20 x 333.75 = 6,675.00); what is left after the delivery below.
    const batch = async (lineNo: number, product: string, name: string, number: string, cost: string, total: string, remaining: string) => {
      const line = await one(
        "INSERT INTO purchase_lines (id, purchase_id, line_no, product_id, quantity, received_quantity, unit_cost, recommended_unit_price, line_total, product_name_en_snapshot, unit_name_snapshot) VALUES (gen_random_uuid(), $1, $2, $3, 20, 20, $4, 0, $5, $6, 'x') RETURNING id",
        [purchase, lineNo, product, cost, total, name],
      );
      return one(
        "INSERT INTO stock_batches (id, batch_number, purchase_line_id, product_id, supplier_id, unit_cost, recommended_unit_price, initial_quantity, remaining_quantity, status, first_received_at, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, 0, 20, $6, 'ACTIVE', now(), now()) RETURNING id",
        [number, line, product, supplier, cost, remaining],
      );
    };
    const oilBatch = await batch(1, oil, "Coconut Oil", "B-RCP-0001", "401.2500", "8025.00", "8");
    const dhalBatch = await batch(2, dhal, "Mysore Dhal", "B-RCP-0002", "333.7500", "6675.00", "16.5");
    ids.shop = await one(
      "INSERT INTO shops (id, name, owner_name, phone, address, city, updated_at) VALUES (gen_random_uuid(), 'Dilani Stores', 'Dilani Perera', '076 555 1234', '45 Temple Road', 'Galle', now()) RETURNING id",
    );
    // 12 x 450 = 5,400.00 and 3.5 x 380 = 1,330.00; costs 4,815.00 and 1,168.13.
    ids.delivery = await one(
      "INSERT INTO deliveries (id, invoice_number, shop_id, delivery_date, shop_name_snapshot, shop_owner_name_snapshot, shop_phone_snapshot, shop_address_snapshot, total_amount, shop_potential_profit, cogs_amount, created_by_id, updated_at) VALUES (gen_random_uuid(), 'INV-RCP-0001', $1, $2, 'Dilani Stores', 'Dilani Perera', '076 555 1234', '45 Temple Road, Galle', 6730.00, 980.00, 5983.13, $3, now()) RETURNING id",
      [ids.shop, TODAY, owner],
    );
    const line = (no: number, product: string, batchId: string, qty: string, en: string, si: string | null, unit: string, cost: string, price: string, retail: string, total: string, lineCost: string, shopProfit: string, delivery = ids.delivery) =>
      client.query(
        "INSERT INTO delivery_lines (id, delivery_id, line_no, product_id, batch_id, quantity, product_name_en_snapshot, product_name_si_snapshot, invoice_display_name_snapshot, unit_name_snapshot, unit_cost_snapshot, recommended_unit_price_snapshot, distributor_unit_price, shop_retail_unit_price, line_total, line_cost, shop_potential_profit) VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 0, $11, $12, $13, $14, $15)",
        [delivery, no, product, batchId, qty, en, si, si ?? en, unit, cost, price, retail, total, lineCost, shopProfit],
      );
    await line(1, oil, oilBatch, "12", "Coconut Oil", "පොල් තෙල්", "Piece", "401.2500", "450.00", "520.00", "5400.00", "4815.00", "840.00");
    await line(2, dhal, dhalBatch, "3.5", "Mysore Dhal", null, "Kilogram", "333.7500", "380.00", "420.00", "1330.00", "1168.13", "140.00");

    // Invoices of 1, 20 and 30 items with long Sinhala names (and long English fallbacks) for the
    // complete-printing checks. Stock stays consistent: bought n, delivered n, remaining 0.
    const sizes = [1, 20, 30];
    const longPurchase = await one(
      "INSERT INTO purchases (id, purchase_number, supplier_id, purchase_date, total_amount, status, payment_status, created_by_id, updated_at) VALUES (gen_random_uuid(), 'PUR-RCP-0002', $1, CURRENT_DATE - 3, $2, 'RECEIVED', 'UNPAID', $3, now()) RETURNING id",
      [supplier, 80 * sizes.reduce((a, n) => a + n, 0), owner],
    );
    const milk = await one(
      "INSERT INTO products (id, product_name_en, product_name_si, sku, unit_id, updated_at) VALUES (gen_random_uuid(), 'Full Cream Milk Powder Family Pack', 'පවුලේ සැමට සම්පූර්ණ ආහාරයක් වන කිරි පිටි පැකට්ටුව', 'RCP-MLK', $1, now()) RETURNING id",
      [pcs],
    );
    let offset = 0;
    for (const n of sizes) {
      const total = Array.from({ length: n }, (_, i) => 100 + i).reduce((a, v) => a + v, 0); // line i costs the shop 100 + i
      ids[`long${n}`] = await one(
        "INSERT INTO deliveries (id, invoice_number, shop_id, delivery_date, shop_name_snapshot, shop_owner_name_snapshot, shop_phone_snapshot, shop_address_snapshot, total_amount, shop_potential_profit, cogs_amount, created_by_id, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, 'Dilani Stores', 'Dilani Perera', '076 555 1234', '45 Temple Road, Galle', $4, $5, $6, $7, now()) RETURNING id",
        [`INV-RCPL-${String(n).padStart(2, "0")}`, ids.shop, TODAY, total, 20 * n, 80 * n, owner],
      );
      // One statement per invoice (fast on a slow link). One batch per line (an invoice takes each batch
      // once): bought 1, delivered 1, remaining 0. A different price per line -> one receipt row each;
      // odd lines have a long Sinhala name, even lines only English (the fallback).
      await client.query(
        `WITH pl AS (
           INSERT INTO purchase_lines (id, purchase_id, line_no, product_id, quantity, received_quantity, unit_cost, recommended_unit_price, line_total, product_name_en_snapshot, unit_name_snapshot)
           SELECT gen_random_uuid(), $1, $2 + g, $3, 1, 1, 80, 0, 80, 'Full Cream Milk Powder Family Pack', 'x' FROM generate_series(1, $4::int) g
           RETURNING id, line_no
         ), b AS (
           INSERT INTO stock_batches (id, batch_number, purchase_line_id, product_id, supplier_id, unit_cost, recommended_unit_price, initial_quantity, remaining_quantity, status, first_received_at, updated_at)
           SELECT gen_random_uuid(), 'B-RCPL-' || lpad(pl.line_no::text, 3, '0'), pl.id, $3, $5, 80, 0, 1, 0, 'ACTIVE', now(), now() FROM pl
           RETURNING id, purchase_line_id
         )
         INSERT INTO delivery_lines (id, delivery_id, line_no, product_id, batch_id, quantity, product_name_en_snapshot, product_name_si_snapshot, invoice_display_name_snapshot, unit_name_snapshot, unit_cost_snapshot, recommended_unit_price_snapshot, distributor_unit_price, shop_retail_unit_price, line_total, line_cost, shop_potential_profit)
         SELECT gen_random_uuid(), $6, x.i, $3, b.id, 1, y.en, y.si, coalesce(y.si, y.en), 'Piece', 80, 0, 99 + x.i, 119 + x.i, 99 + x.i, 80, 20
         FROM b JOIN pl ON pl.id = b.purchase_line_id
         CROSS JOIN LATERAL (SELECT pl.line_no - $2 AS i) x
         CROSS JOIN LATERAL (SELECT 'Full Cream Milk Powder Family Pack 400 g, item number ' || x.i AS en,
                                    CASE WHEN x.i % 2 = 1 THEN 'පවුලේ සැමට සම්පූර්ණ ආහාරයක් වන කිරි පිටි පැකට්ටුව අංක ' || x.i END AS si) y`,
        [longPurchase, offset, milk, n, supplier, ids[`long${n}`]],
      );
      offset += n;
    }

    // A shop that still owes on an older invoice, for the previous balance on its newer invoice:
    // INV-RCPB-01 (2 days ago, 2 x 500 = 1,000.00) and INV-RCPB-02 (today, 1 x 500 = 500.00), both
    // unpaid, from one batch of 3 (bought 3, delivered 3, remaining 0).
    const owingPurchase = await one(
      "INSERT INTO purchases (id, purchase_number, supplier_id, purchase_date, total_amount, status, payment_status, created_by_id, updated_at) VALUES (gen_random_uuid(), 'PUR-RCPB-0001', $1, CURRENT_DATE - 3, 1200, 'RECEIVED', 'UNPAID', $2, now()) RETURNING id",
      [supplier, owner],
    );
    const owingLine = await one(
      "INSERT INTO purchase_lines (id, purchase_id, line_no, product_id, quantity, received_quantity, unit_cost, recommended_unit_price, line_total, product_name_en_snapshot, unit_name_snapshot) VALUES (gen_random_uuid(), $1, 1, $2, 3, 3, 400, 0, 1200, 'Coconut Oil', 'x') RETURNING id",
      [owingPurchase, oil],
    );
    const owingBatch = await one(
      "INSERT INTO stock_batches (id, batch_number, purchase_line_id, product_id, supplier_id, unit_cost, recommended_unit_price, initial_quantity, remaining_quantity, status, first_received_at, updated_at) VALUES (gen_random_uuid(), 'B-RCPB-001', $1, $2, $3, 400, 0, 3, 0, 'ACTIVE', now(), now()) RETURNING id",
      [owingLine, oil, supplier],
    );
    ids.owingShop = await one(
      "INSERT INTO shops (id, name, owner_name, phone, address, city, updated_at) VALUES (gen_random_uuid(), 'Kamal Traders', 'Kamal Silva', '071 222 3344', '8 Station Road', 'Matara', now()) RETURNING id",
    );
    const twoDaysAgo = new Date(Date.UTC(Number(Y), Number(M) - 1, Number(D) - 2)).toISOString().slice(0, 10);
    for (const [key, number, day, qty] of [
      ["owingOld", "INV-RCPB-01", twoDaysAgo, 2],
      ["owingNew", "INV-RCPB-02", TODAY, 1],
    ] as const) {
      ids[key] = await one(
        "INSERT INTO deliveries (id, invoice_number, shop_id, delivery_date, shop_name_snapshot, shop_owner_name_snapshot, shop_phone_snapshot, shop_address_snapshot, total_amount, shop_potential_profit, cogs_amount, created_by_id, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, 'Kamal Traders', 'Kamal Silva', '071 222 3344', '8 Station Road, Matara', $4, $5, $6, $7, now()) RETURNING id",
        [number, ids.owingShop, day, 500 * qty, 60 * qty, 400 * qty, owner],
      );
      await line(1, oil, owingBatch, String(qty), "Coconut Oil", "පොල් තෙල්", "Piece", "400.0000", "500.00", "560.00", (500 * qty).toFixed(2), (400 * qty).toFixed(2), (60 * qty).toFixed(2), ids[key]);
    }
  });
});

test.describe("business profile and shop receipt", () => {
  test("the owner sets the business details printed on receipts", async ({ page }) => {
    await login(page);
    await page.goto("/settings");
    await v(page.getByLabel("Business name")).fill("");
    await v(page.getByRole("button", { name: "Save business profile" })).click();
    await expect(v(page.getByText("Enter the business name."))).toBeVisible();
    await v(page.getByLabel("Business name")).fill("Abeysekara Distributors");
    await v(page.getByLabel("Phone")).fill("077 123 9876");
    await v(page.getByLabel("Signed by (name)")).fill("Tharidu abeysekara");
    await v(page.getByLabel("Signed by (title)")).fill("Warehouse Manager");
    // Two lines: the owner puts a phone number under the thank-you (a made-up number here).
    await v(page.getByLabel("Footer note")).fill("Thank you!\n077 000 1234");
    await v(page.getByLabel("Receipt paper width")).selectOption({ label: "80 mm" });
    await v(page.getByRole("button", { name: "Save business profile" })).click();
    await expect(toast(page, "Business profile saved.")).toBeVisible();
    const row = await queryOne<Record<string, unknown>>("SELECT business_name, signatory_name, signatory_title, receipt_paper_mm, invoice_footer_note FROM business_settings WHERE id = 1");
    expect(row).toEqual({ business_name: "Abeysekara Distributors", signatory_name: "Tharidu abeysekara", signatory_title: "Warehouse Manager", receipt_paper_mm: 80, invoice_footer_note: "Thank you!\n077 000 1234" });
  });

  test("the logo is uploaded from Settings and printed on the A4 invoice and reports", async ({ page }) => {
    await login(page);
    await page.goto("/settings");
    const chooser = page.waitForEvent("filechooser"); // the button works once the form is interactive
    await v(page.getByRole("button", { name: "Choose image" })).click();
    await (await chooser).setFiles({ name: "logo.png", mimeType: "image/png", buffer: makePng(64, 64, [31, 56, 100]) });
    await expect(v(page.getByTestId("image-preview"))).toBeVisible();
    await v(page.getByRole("button", { name: "Save business profile" })).click();
    await expect(toast(page, "Business profile saved.")).toBeVisible();
    const saved = await queryOne<{ logo_url: string; logo_public_id: string }>("SELECT logo_url, logo_public_id FROM business_settings WHERE id = 1");
    expect(saved?.logo_public_id).toMatch(/^retail-distribution\/e2e-tests\/branding\//); // test runs never touch the real logo folder
    expect(saved?.logo_url).toMatch(/^https:\/\/res\.cloudinary\.com\//);

    // A4 invoice: letterhead with the logo, navy title, no internal figures.
    await page.goto(`/deliveries/${ids.delivery}/invoice`);
    const invoice = v(page.getByTestId("invoice-document"));
    await expect(invoice.getByTestId("invoice-business")).toHaveText("Abeysekara Distributors");
    await expect(invoice.getByTestId("doc-logo").locator("img")).toHaveAttribute("src", /res\.cloudinary\.com/);
    await expect(invoice).toContainText("Sales invoice");
    await expect(invoice.getByTestId("invoice-number")).toHaveText("INV-RCP-0001");
    await expect(invoice.getByTestId("invoice-signatory")).toHaveText("Tharidu abeysekara, Warehouse Manager");
    const html = await (await page.request.get(`/deliveries/${ids.delivery}/invoice`)).text();
    // T134: batch numbers are printed on the final invoice; buying prices, costs and suppliers never are.
    await expect(invoice.getByTestId("invoice-line-batch").first()).toContainText("B-RCP-");
    for (const secret of ["401.25", "333.75", "4815", "Receipt Test Supplier"]) expect(html, secret).not.toContain(secret);
    if (process.env.E2E_SCREENSHOTS) {
      await page.emulateMedia({ media: "print" });
      writeFileSync(`${process.env.E2E_SCREENSHOTS}/invoice-a4.pdf`, await page.pdf({ preferCSSPageSize: true, printBackground: true }));
      await page.emulateMedia({ media: "screen" });
    }

    // A4 report: the same letterhead, meta box, cards, signatures.
    await page.goto("/reports/view?report=sales-by-shop");
    const report = v(page.getByTestId("finance-report"));
    await expect(report.getByTestId("doc-business-name")).toHaveText("Abeysekara Distributors");
    await expect(report.getByTestId("doc-logo").locator("img")).toBeVisible();
    await expect(report.getByTestId("doc-meta")).toContainText("Prepared by");
    await expect(report.getByTestId("doc-signatures")).toContainText("Authorized by");
    if (process.env.E2E_SCREENSHOTS) {
      await report.screenshot({ path: `${process.env.E2E_SCREENSHOTS}/report-a4.png` });
      await page.emulateMedia({ media: "print" });
      writeFileSync(`${process.env.E2E_SCREENSHOTS}/report-a4.pdf`, await page.pdf({ preferCSSPageSize: true, printBackground: true }));
      await page.emulateMedia({ media: "screen" });
    }

    // Removing the logo clears it (and deletes the Cloudinary image after saving).
    await page.goto("/settings");
    await v(page.getByRole("button", { name: "Remove image" })).click();
    await v(page.getByRole("button", { name: "Save business profile" })).click();
    await expect(toast(page, "Business profile saved.")).toBeVisible();
    expect(await queryOne("SELECT logo_url, logo_public_id FROM business_settings WHERE id = 1")).toEqual({ logo_url: null, logo_public_id: null });
  });

  test("the 80 mm receipt follows the design and carries no internal figures", async ({ page }) => {
    await login(page);
    await page.goto(`/deliveries/${ids.delivery}`);
    await v(page.getByRole("link", { name: "Print receipt" })).click();
    await expect(page).toHaveURL(new RegExp(`/deliveries/${ids.delivery}/receipt`));
    const receipt = v(page.getByTestId("thermal-receipt"));
    await expect(receipt).toHaveAttribute("data-paper", "80");
    await expect(receipt.getByTestId("receipt-business")).toHaveText("Abeysekara Distributors");
    await expect(receipt).toContainText("INVOICE");
    await expect(receipt.getByTestId("receipt-number")).toHaveText("INV-RCP-0001");
    await expect(receipt.getByTestId("receipt-date")).toHaveText(`${D}/${M}/${Y}`);
    await expect(receipt.getByTestId("receipt-shop")).toHaveText("Dilani Stores");
    for (const text of ["Invoice to:", "Dilani Perera", "45 Temple Road, Galle", "076 555 1234", "Item", "Qty / Unit", "Unit Price", "Retail Price", "Total", "Amount Paid", "Outstanding Balance", "Tharidu abeysekara", "Warehouse Manager", "Tel: 077 123 9876"]) {
      await expect(receipt).toContainText(text);
    }
    await expect(receipt.getByTestId("receipt-item-name")).toHaveText(["පොල් තෙල්", "Mysore Dhal"]); // Sinhala first, English fallback
    await expect(receipt.getByTestId("receipt-item").first()).toContainText("12 pcs");
    await expect(receipt.getByTestId("receipt-item-total")).toHaveText(["5,400.00", "1,330.00"]);
    await expect(receipt.getByTestId("receipt-total")).toHaveText(formatMoney("6730"));
    await expect(receipt.getByTestId("receipt-product-count")).toHaveText("2"); // two product lines (12 + 3.5 units: never the quantities)
    await expect(receipt.getByTestId("receipt-paid")).toHaveText(formatMoney("0"));
    await expect(receipt.getByTestId("receipt-outstanding")).toHaveText(formatMoney("6730"));
    // The footer prints as two lines: thank-you, then the number.
    await expect(receipt.getByTestId("receipt-footer")).toHaveText("Thank you! 077 000 1234");
    expect(await receipt.getByTestId("receipt-footer").innerText()).toBe("Thank you!\n077 000 1234");

    const html = await (await page.request.get(`/deliveries/${ids.delivery}/receipt`)).text();
    for (const secret of ["B-RCP-", "401.25", "333.75", "4815", "5983.13", "unitCost", "cogs", "Receipt Test Supplier"]) expect(html, secret).not.toContain(secret);
    // RawBT is an Android app: not offered on a desktop browser.
    await expect(page.getByTestId("receipt-rawbt")).toHaveCount(0);
    // The owner's choice: only Download receipt (and Print with RawBT on Android); no other print or share buttons.
    await expect(v(page.getByTestId("receipt-toolbar").getByRole("button", { name: "Download receipt" }))).toBeVisible();
    for (const gone of ["Share image", "Bluetooth printer", "Print"]) await expect(page.getByRole("button", { name: gone, exact: true })).toHaveCount(0);

    // Fits the paper: 80 mm wide at 96 px per inch, and only the receipt prints.
    const width = await receipt.evaluate((el) => el.getBoundingClientRect().width);
    expect(Math.abs(width - (80 * 96) / 25.4)).toBeLessThan(2);
    await page.emulateMedia({ media: "print" });
    await expect(page.getByRole("complementary")).toBeHidden();
    await expect(v(page.getByTestId("receipt-toolbar"))).toHaveCount(0);
    const pdf = await page.pdf({ width: "80mm", height: "200mm", printBackground: true, margin: { top: "0", bottom: "0", left: "0", right: "0" } });
    expect(pdf.subarray(0, 4).toString()).toBe("%PDF");
    expect(pdf.toString("latin1")).toMatch(/NotoSansSinhala/);
    if (process.env.E2E_SCREENSHOTS) {
      await receipt.screenshot({ path: `${process.env.E2E_SCREENSHOTS}/receipt-80mm.png` });
      writeFileSync(`${process.env.E2E_SCREENSHOTS}/receipt-80mm.pdf`, pdf);
    }
  });

  test("58 mm layout is remembered on this device and the downloaded receipt is at printer resolution", async ({ page }) => {
    await login(page);
    await page.goto(`/deliveries/${ids.delivery}/receipt`);
    await v(page.getByRole("radio", { name: "58 mm" })).click();
    const receipt = v(page.getByTestId("thermal-receipt"));
    await expect(receipt).toHaveAttribute("data-paper", "58");
    await expect(receipt.getByTestId("receipt-item").first()).toContainText("12 pcs × 450.00 (520.00)");
    await page.reload();
    await expect(v(page.getByTestId("thermal-receipt"))).toHaveAttribute("data-paper", "58");
    if (process.env.E2E_SCREENSHOTS) await v(page.getByTestId("thermal-receipt")).screenshot({ path: `${process.env.E2E_SCREENSHOTS}/receipt-58mm.png` });

    const download = page.waitForEvent("download");
    await v(page.getByRole("button", { name: "Download receipt" })).click();
    const file = await download;
    expect(file.suggestedFilename()).toBe("INV-RCP-0001-receipt-58mm.pdf");
    const pdf = readFileSync(await file.path()).toString("latin1");
    expect(pdf.startsWith("%PDF-1.4")).toBe(true);
    expect(pdf).toMatch(/\/MediaBox \[0 0 164\.409 /); // 58 mm wide
    const size = /\/Width (\d+) \/Height (\d+) \/ColorSpace \/DeviceGray \/BitsPerComponent 1/.exec(pdf)!;
    expect(Number(size[1])).toBe(384); // 58 mm paper = 384 dots at 203 dpi
    expect(Number(size[2])).toBeGreaterThan(600);
    await expect(v(page.getByTestId("receipt-status"))).toHaveText("Receipt PDF downloaded (58 mm wide).");
  });
});

test.describe("RawBT on Android (58 mm HPRT HM-A200U)", () => {

  test("the 58 mm receipt fits the 48 mm print width, prints as one receipt-sized page and has the shop's details", async ({ browser }) => {
    const context = await browser.newContext({ userAgent: ANDROID_CHROME, viewport: { width: 400, height: 860 } });
    const page = await context.newPage();
    await login(page);
    await page.goto(`/deliveries/${ids.delivery}/receipt`);
    await v(page.getByRole("radio", { name: "58 mm" })).click();
    const receipt = v(page.getByTestId("thermal-receipt"));
    await expect(receipt).toHaveAttribute("data-paper", "58");
    await expect(receipt.getByTestId("receipt-time")).toHaveText(/^\d{2}:\d{2}$/);
    await expect(receipt.getByTestId("receipt-payment-status")).toHaveText("Unpaid");
    await expect(receipt.getByTestId("receipt-shop-margin")).toContainText(formatMoney("980"));
    await expect(receipt.getByTestId("receipt-business-contact")).toContainText(["Tel: 077 123 9876"]);
    await expect(receipt.getByTestId("receipt-item-name")).toHaveText(["පොල් තෙල්", "Mysore Dhal"]); // Sinhala first, English fallback

    // 58 mm paper, 5 mm each side, 48 mm of content; nothing sticks out of the 48 mm.
    const fit = await receipt.evaluate((el) => {
      const style = getComputedStyle(el);
      const box = el.getBoundingClientRect();
      const left = box.left + parseFloat(style.paddingLeft);
      const right = box.right - parseFloat(style.paddingRight);
      const outside = [...el.querySelectorAll("*")].filter((c) => {
        const r = c.getBoundingClientRect();
        return r.width > 0 && (r.left < left - 0.5 || r.right > right + 0.5);
      }).length;
      return { width: box.width, content: right - left, outside, overflow: el.scrollWidth - el.clientWidth };
    });
    const mm = (n: number) => (n * 96) / 25.4;
    expect(Math.abs(fit.width - mm(58))).toBeLessThan(1);
    expect(Math.abs(fit.content - mm(48))).toBeLessThan(1);
    expect(fit.outside).toBe(0);
    expect(fit.overflow).toBeLessThanOrEqual(0);

    // Printing uses the page size the receipt declares: one 58 mm page, never A4, no blank pages.
    await page.emulateMedia({ media: "print" });
    await expect(page.getByTestId("receipt-toolbar")).toBeHidden();
    const pdf = (await page.pdf({ preferCSSPageSize: true, printBackground: true })).toString("latin1");
    expect(pdf.match(/\/Type\s*\/Page\b(?!s)/g)?.length).toBe(1);
    const box = /\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/.exec(pdf)!;
    expect(Math.abs(Number(box[1]) - (58 * 72) / 25.4)).toBeLessThan(1.5); // 58 mm wide, not 595 pt (A4)
    expect(Number(box[2])).toBeLessThan(842); // shorter than A4
    await page.emulateMedia({ media: "screen" });

    // Download receipt: one page as wide as the roll holding the 384-dot printer image.
    const download = page.waitForEvent("download");
    await v(page.getByRole("button", { name: "Download receipt" })).click();
    const file = await download;
    expect(file.suggestedFilename()).toBe("INV-RCP-0001-receipt-58mm.pdf");
    const receiptPdf = readFileSync(await file.path()).toString("latin1");
    expect(receiptPdf.startsWith("%PDF-1.4")).toBe(true);
    expect(receiptPdf).toMatch(/\/MediaBox \[0 0 164\.409 /);
    expect(receiptPdf).toMatch(/\/Width 384 \/Height \d+ \/ColorSpace \/DeviceGray \/BitsPerComponent 1/);
    if (process.env.E2E_SCREENSHOTS) {
      writeFileSync(`${process.env.E2E_SCREENSHOTS}/receipt-58mm.pdf`, readFileSync(await file.path()));
      await receipt.screenshot({ path: `${process.env.E2E_SCREENSHOTS}/receipt-58mm-android.png` });
    }
    await context.close();
  });

  test("Print with RawBT: the full ESC/POS image, no false failure, double taps ignored, Retry and another copy always work", async ({ browser }) => {
    const context = await browser.newContext({ userAgent: ANDROID_CHROME, viewport: { width: 400, height: 860 } });
    // As on the owner's phone: font loading fails with "A network error occurred." (next/font's fallback
    // faces point at local Arial, which Android lacks). The receipt must still be prepared and sent.
    await context.addInitScript(() => {
      FontFaceSet.prototype.load = () => Promise.reject(new DOMException("A network error occurred.", "NetworkError"));
    });
    const page = await context.newPage();
    const dialogs: string[] = [];
    page.on("dialog", (dialog) => {
      dialogs.push(dialog.message());
      void dialog.dismiss();
    });
    await login(page);
    await page.goto(`/deliveries/${ids.delivery}/receipt`);
    await v(page.getByRole("radio", { name: "58 mm" })).click();
    const toolbar = page.getByTestId("receipt-toolbar");
    const link = v(page.getByTestId("receipt-rawbt"));
    await expect(link).toHaveAttribute("href", /^intent:base64,/, { timeout: 30_000 });
    await expect(link).toHaveText("Print with RawBT");
    await expect(link).toHaveAttribute("data-route", "direct");
    const href = (await link.getAttribute("href"))!;
    const [data, intent] = href.split("#");
    expect(intent).toMatch(/^Intent;scheme=rawbt;package=ru\.a402d\.rawbtprinter;S\.browser_fallback_url=[^;]+;end;$/);
    const fallback = decodeURIComponent(/S\.browser_fallback_url=([^;]+)/.exec(intent)![1]);
    expect(new URL(fallback).pathname + new URL(fallback).search).toBe(`/deliveries/${ids.delivery}/receipt?rawbt=missing`);
    const job = Buffer.from(data.slice("intent:base64,".length), "base64");
    expect([...job.subarray(0, 10)]).toEqual([0x1b, 0x40, 0x1d, 0x76, 0x30, 0x00, 48, 0, 64, 0]); // reset, raster 384 dots (48 mm) wide
    expect([...job.subarray(-3)]).toEqual([0x1b, 0x64, 6]); // feed so the footer clears the tear bar
    expect(job.length).toBeGreaterThan(48 * 600);
    await expect(page.getByTestId("receipt-status")).toHaveCount(0); // ready, no error although every font load failed
    if (process.env.E2E_SCREENSHOTS) writeFileSync(`${process.env.E2E_SCREENSHOTS}/receipt-58mm-printer.png`, rasterPng(job));

    // Which address does a tap really open? A click listener on window runs last, after the page
    // has handled the tap (and re-rendered), right before the browser follows the link: it
    // records the link's href at that moment, then keeps the test browser here (no RawBT).
    // (Before this check a tap followed "#": the page cleared the link while handling the tap.)
    await page.evaluate(() => {
      const followed: (string | null)[] = [];
      Object.assign(window, { followed });
      window.addEventListener("click", (e) => {
        const a = (e.target as Element).closest("a[data-testid^=receipt-rawbt]");
        if (!a) return;
        if (!e.defaultPrevented) followed.push(a.getAttribute("href"));
        e.preventDefault();
      });
    });
    const followed = () => page.evaluate(() => (window as unknown as { followed: (string | null)[] }).followed);
    const firstJob = await toolbar.getAttribute("data-job-id");

    // An accidental double tap sends once, and the tap opens exactly the prepared RawBT link.
    await link.click();
    await link.click();
    expect(await followed()).toEqual([href]);
    await expect(v(page.getByTestId("receipt-status"))).toHaveText("Opening RawBT…");
    await expect(toolbar).toHaveAttribute("data-print-copies", "1", { timeout: 10_000 });
    await expect(toolbar).toHaveAttribute("data-print-phase", "sent");
    // Reported as handed over, never as printed, and never as a failure just because the page can't see RawBT.
    await expect(v(page.getByTestId("receipt-status"))).toHaveText(/^Sent to RawBT at \d{2}:\d{2}\. Check your printer\./);
    await expect(page.getByText(/printed successfully|RawBT didn't open/i)).toHaveCount(0);

    // A fresh job is prepared for the next tap.
    const retry = v(page.getByTestId("receipt-rawbt-retry"));
    await expect(retry).toHaveText("Nothing printed? Retry");
    await expect(toolbar).not.toHaveAttribute("data-job-id", firstJob!, { timeout: 30_000 });
    await expect(toolbar).not.toHaveAttribute("data-job-id", "");
    const secondJob = await toolbar.getAttribute("data-job-id");

    // Retry sends at once, no question, with its own freshly prepared link.
    const retryHref = (await retry.getAttribute("href"))!;
    expect(retryHref).toMatch(/^intent:base64,/);
    await retry.click();
    expect(await followed()).toEqual([href, retryHref]);
    await expect(toolbar).toHaveAttribute("data-print-copies", "2", { timeout: 10_000 });
    await expect(toolbar).not.toHaveAttribute("data-job-id", secondJob!, { timeout: 30_000 });
    await expect(toolbar).not.toHaveAttribute("data-job-id", "");

    // Another copy needs a second tap (no pop-up dialog, which can stop Android opening RawBT).
    const copy = v(page.getByTestId("receipt-rawbt-copy"));
    await copy.click();
    await expect(copy).toHaveText("Tap again to print");
    await expect(v(page.getByTestId("receipt-status"))).toContainText("Print another copy? Tap “Tap again to print” to confirm. The printer may still be busy");
    await expect(toolbar).toHaveAttribute("data-print-copies", "2");
    expect(await followed()).toHaveLength(2); // the first tap only asked
    const copyHref = (await copy.getAttribute("href"))!;
    expect(copyHref).toMatch(/^intent:base64,/);
    await copy.click();
    expect(await followed()).toEqual([href, retryHref, copyHref]);
    await expect(toolbar).toHaveAttribute("data-print-copies", "3", { timeout: 10_000 });
    expect(dialogs).toEqual([]);

    // Chrome's fallback when RawBT isn't installed: an accurate message and the Play Store link.
    await page.goto(`/deliveries/${ids.delivery}/receipt?rawbt=missing`);
    await expect(v(page.getByTestId("receipt-status"))).toContainText("Could not open RawBT: it isn't installed on this phone");
    await expect(v(page.getByRole("link", { name: "Get RawBT on Google Play" }))).toHaveAttribute("href", "https://play.google.com/store/apps/details?id=ru.a402d.rawbtprinter");
    // Browser print stays available as a fallback.
    await expect(v(page.getByTestId("receipt-browser-print"))).toBeVisible();
    await context.close();
  });

  const rowsBySize: Record<number, number> = {};
  for (const n of [1, 20, 30]) {
    test(`${n}-item invoice: every item, the totals and the footer reach the printer image`, async ({ browser }) => {
      const context = await browser.newContext({ userAgent: ANDROID_CHROME, viewport: { width: 400, height: 860 } });
      const page = await context.newPage();
      await login(page);
      await page.goto(`/deliveries/${ids[`long${n}`]}/receipt`);
      await v(page.getByRole("radio", { name: "58 mm" })).click();
      const receipt = v(page.getByTestId("thermal-receipt"));
      const prices = Array.from({ length: n }, (_, i) => 100 + i);
      const total = prices.reduce((a, b) => a + b, 0);
      await expect(receipt.getByTestId("receipt-item")).toHaveCount(n);
      await expect(receipt.getByTestId("receipt-item-name").first()).toHaveText("පවුලේ සැමට සම්පූර්ණ ආහාරයක් වන කිරි පිටි පැකට්ටුව අංක 1");
      if (n > 1) await expect(receipt.getByTestId("receipt-item-name").nth(1)).toHaveText("Full Cream Milk Powder Family Pack 400 g, item number 2"); // English fallback
      await expect(receipt.getByTestId("receipt-item-total").last()).toHaveText(`${prices[n - 1]}.00`);
      await expect(receipt.getByTestId("receipt-total")).toHaveText(formatMoney(String(total)));
      await expect(receipt.getByTestId("receipt-product-count")).toHaveText(String(n)); // one per line
      await expect(receipt.getByTestId("receipt-outstanding")).toHaveText(formatMoney(String(total)));
      await expect(receipt.getByTestId("receipt-payment-status")).toHaveText("Unpaid");
      await expect(receipt.getByTestId("receipt-shop-margin")).toContainText(formatMoney(String(20 * n)));
      await expect(receipt.getByTestId("receipt-footer")).toHaveText("Thank you! 077 000 1234");
      // No internal figures in the page.
      const html = await (await page.request.get(`/deliveries/${ids[`long${n}`]}/receipt`)).text();
      for (const secret of ["B-RCPL-", "80.0000", "PUR-RCP", "cogs", "unitCost", "Receipt Test Supplier"]) expect(html, secret).not.toContain(secret);

      // The printer image (same drawing the RawBT job uses), from the downloaded receipt.
      const toolbar = page.getByTestId("receipt-toolbar");
      await expect(toolbar).not.toHaveAttribute("data-job-id", "", { timeout: 30_000 });
      const jobRows = Number(await toolbar.getAttribute("data-job-rows"));
      const download = page.waitForEvent("download");
      await v(page.getByRole("button", { name: "Download receipt" })).click();
      const image = pdfImage(readFileSync(await (await download).path()));
      expect(image.width).toBe(384);
      expect(image.height).toBe(jobRows);
      rowsBySize[n] = image.height;
      // Ink right down to the footer: the last printed row is within the 8 trailing blank rows kept.
      const inked = (y: number) => image.bits.subarray(y * 48, (y + 1) * 48).some((b) => b !== 0);
      let last = image.height - 1;
      while (last > 0 && !inked(last)) last--;
      expect(image.height - 1 - last).toBeLessThanOrEqual(8);
      let first = 0;
      while (first < image.height && !inked(first)) first++;
      expect(first).toBeLessThan(60); // starts with the business name, nothing lost at the top either

      // The RawBT job carries exactly this image, all of it: inside the link (short receipts) or as a picture file (long ones).
      const job = Buffer.from(rasterJob(new Uint8Array(image.bits), 384, image.height, { feedLines: RAWBT_FEED_LINES }));
      const route = rawbtRoute(bytesToBase64(job).length);
      const action = v(page.getByTestId("receipt-rawbt"));
      await expect(action).toHaveAttribute("data-route", route);
      if (route === "direct") {
        const href = (await action.getAttribute("href"))!;
        expect(Buffer.from(href.slice("intent:base64,".length, href.indexOf("#")), "base64").equals(job)).toBe(true);
      } else {
        await expect(v(page.getByText("This receipt is long, so it goes to RawBT as a picture"))).toBeVisible();
      }
      if (n === 30) {
        expect(rowsBySize[30]).toBeGreaterThan(rowsBySize[20]);
        expect(rowsBySize[20]).toBeGreaterThan(rowsBySize[1]);
        if (process.env.E2E_SCREENSHOTS) writeFileSync(`${process.env.E2E_SCREENSHOTS}/receipt-30-items-printer.png`, rasterPng(job));
      }
      await context.close();
    });
  }
});

test.describe("previous balance on the shop's invoice and receipt", () => {
  test("a newer invoice shows what the shop still owes from before and the total outstanding; it follows payments", async ({ browser }) => {
    const context = await browser.newContext({ userAgent: ANDROID_CHROME, viewport: { width: 400, height: 860 } });
    const page = await context.newPage();
    await login(page);

    // The newer invoice: this invoice 500.00 + still owed from INV-RCPB-01 1,000.00 = 1,500.00.
    await page.goto(`/deliveries/${ids.owingNew}/invoice`);
    const doc = v(page.getByTestId("invoice-document"));
    await expect(doc.getByTestId("invoice-outstanding")).toHaveText(formatMoney("500"));
    await expect(doc.getByTestId("invoice-previous-balance")).toHaveText(formatMoney("1000"));
    await expect(doc.getByTestId("invoice-balance-due")).toHaveText(formatMoney("1500"));
    await expect(doc).toContainText("Previous balance");
    await expect(doc).toContainText("Total outstanding");

    const jobRows = async (delivery: string) => {
      await page.goto(`/deliveries/${delivery}/receipt`);
      await v(page.getByRole("radio", { name: "58 mm" })).click();
      const toolbar = page.getByTestId("receipt-toolbar");
      await expect(toolbar).not.toHaveAttribute("data-job-rows", "", { timeout: 30_000 });
      return Number(await toolbar.getAttribute("data-job-rows"));
    };
    const newRows = await jobRows(ids.owingNew);
    const receipt = v(page.getByTestId("thermal-receipt"));
    await expect(receipt.getByTestId("receipt-outstanding")).toHaveText(formatMoney("500"));
    await expect(receipt.getByTestId("receipt-previous-balance")).toHaveText(formatMoney("1000"));
    await expect(receipt.getByTestId("receipt-total-due")).toHaveText(formatMoney("1500"));
    await expect(receipt.getByTestId("receipt-balance")).toContainText("Previous Balance");
    await expect(receipt.getByTestId("receipt-balance")).toContainText("Total Outstanding");

    // The older invoice: nothing was owed before it (a later invoice never counts), so no extra lines.
    const oldRows = await jobRows(ids.owingOld);
    await expect(v(page.getByTestId("thermal-receipt")).getByTestId("receipt-outstanding")).toHaveText(formatMoney("1000"));
    await expect(page.getByTestId("receipt-balance")).toHaveCount(0);
    // Same single item on both: the printer image of the newer receipt is taller by the two balance lines.
    expect(newRows).toBeGreaterThan(oldRows + 40);
    await page.goto(`/deliveries/${ids.owingOld}/invoice`);
    await expect(v(page.getByTestId("invoice-document")).getByTestId("invoice-outstanding")).toHaveText(formatMoney("1000"));
    await expect(page.getByTestId("invoice-previous-balance")).toHaveCount(0);

    // The shop pays 400.00 on the older invoice: the newer receipt shows what is owed now.
    await page.goto(`/payments/collect?shop=${ids.owingShop}`);
    await v(page.getByRole("checkbox", { name: "Pay INV-RCPB-01" })).check();
    await v(page.getByLabel("Amount for INV-RCPB-01")).fill("400");
    await v(page.getByLabel("Payment amount")).fill("400");
    await v(page.getByRole("button", { name: "Review payment" })).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Confirm payment" }).click();
    await expect(page).toHaveURL(/\/payments\/received\/[0-9a-f-]{36}/, { timeout: 30_000 });
    await page.goto(`/deliveries/${ids.owingNew}/receipt`);
    await expect(v(page.getByTestId("receipt-previous-balance"))).toHaveText(formatMoney("600"));
    await expect(v(page.getByTestId("receipt-total-due"))).toHaveText(formatMoney("1100"));
    await expect(v(page.getByTestId("receipt-outstanding"))).toHaveText(formatMoney("500"));
    await context.close();
  });
});

test.describe("Excel export", () => {
  async function download(page: Page) {
    const event = page.waitForEvent("download");
    await v(page.getByTestId("excel-export")).click();
    const file = await event;
    return { name: file.suggestedFilename(), files: unzipSync(new Uint8Array(readFileSync(await file.path()))) };
  }

  test("financial and stock reports download as workbooks with the same figures", async ({ page }) => {
    await login(page);
    await page.goto("/reports?report=receivables");
    const owed = await queryOne<{ total: string }>(
      `SELECT (COALESCE((SELECT sum(total_amount - paid_amount - adjusted_amount) FROM deliveries WHERE status = 'POSTED' AND fulfilment_status = 'DELIVERED'), 0)
             + COALESCE((SELECT sum(amount - paid_amount - adjusted_amount) FROM shop_balance_adjustments a WHERE direction = 'INCREASE' AND type <> 'REVERSAL'
                         AND NOT EXISTS (SELECT 1 FROM shop_balance_adjustments r WHERE r.reversal_of_id = a.id)), 0))::text AS total`,
    );
    const finance = await download(page);
    expect(finance.name).toMatch(/^shop-outstanding_\d{4}-\d{2}-\d{2}\.xlsx$/);
    const sheet = strFromU8(finance.files["xl/worksheets/sheet1.xml"]);
    expect(sheet).toContain("Dilani Stores");
    expect(sheet).toContain(`<v>${Number(owed!.total)}</v>`); // the outstanding total, as a number

    await page.goto("/inventory/reports?report=valuation");
    const stock = await queryOne<{ total: string }>("SELECT COALESCE(sum(round(remaining_quantity * unit_cost, 2)), 0)::text AS total FROM stock_batches WHERE status = 'ACTIVE' AND remaining_quantity > 0");
    const inventory = await download(page);
    expect(inventory.name).toMatch(/^stock-valuation_\d{4}-\d{2}-\d{2}\.xlsx$/);
    expect(Object.keys(inventory.files).filter((f) => f.startsWith("xl/worksheets/"))).toHaveLength(3); // by product, category, supplier
    expect(strFromU8(inventory.files["xl/worksheets/sheet1.xml"])).toContain(`<v>${Number(stock!.total)}</v>`);
  });

  test("exports need the owner's login", async ({ browser }) => {
    const context = await browser.newContext();
    const response = await context.request.get("/api/export/report?report=profit-loss", { maxRedirects: 0 });
    expect([302, 303, 307, 308]).toContain(response.status());
    expect(response.headers().location).toMatch(/\/login/);
    await context.close();
  });
});
