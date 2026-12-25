import type { Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { strFromU8, unzipSync } from "fflate";
import { formatMoney } from "../../lib/format";
import { calendarDateIn } from "../../lib/time";
import { queryOne, withTestDb } from "./fixtures/db";
import { makePng } from "./fixtures/images";
import { expect, login, test } from "./helpers";

/**
 * Shop receipt for the 58 / 80 mm thermal printer (owner's design), the
 * business profile it prints, and Excel export of reports. Bluetooth printing
 * is exercised end to end against a simulated BLE printer that records the
 * ESC/POS bytes it receives.
 */

const v = <T extends { filter(o: { visible: boolean }): T }>(locator: T) => locator.filter({ visible: true });
const toast = (page: Page, text: string | RegExp) => page.locator("[data-sonner-toast]").filter({ hasText: text });
const ids: Record<string, string> = {};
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
    const line = (no: number, product: string, batchId: string, qty: string, en: string, si: string | null, unit: string, cost: string, price: string, retail: string, total: string, lineCost: string, shopProfit: string) =>
      client.query(
        "INSERT INTO delivery_lines (id, delivery_id, line_no, product_id, batch_id, quantity, product_name_en_snapshot, product_name_si_snapshot, invoice_display_name_snapshot, unit_name_snapshot, unit_cost_snapshot, recommended_unit_price_snapshot, distributor_unit_price, shop_retail_unit_price, line_total, line_cost, shop_potential_profit) VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 0, $11, $12, $13, $14, $15)",
        [ids.delivery, no, product, batchId, qty, en, si, si ?? en, unit, cost, price, retail, total, lineCost, shopProfit],
      );
    await line(1, oil, oilBatch, "12", "Coconut Oil", "පොල් තෙල්", "Piece", "401.2500", "450.00", "520.00", "5400.00", "4815.00", "840.00");
    await line(2, dhal, dhalBatch, "3.5", "Mysore Dhal", null, "Kilogram", "333.7500", "380.00", "420.00", "1330.00", "1168.13", "140.00");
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
    await v(page.getByLabel("Footer note")).fill("Thank you!");
    await v(page.getByLabel("Receipt paper width")).selectOption({ label: "80 mm" });
    await v(page.getByRole("button", { name: "Save business profile" })).click();
    await expect(toast(page, "Business profile saved.")).toBeVisible();
    const row = await queryOne<Record<string, unknown>>("SELECT business_name, signatory_name, signatory_title, receipt_paper_mm FROM business_settings WHERE id = 1");
    expect(row).toEqual({ business_name: "Abeysekara Distributors", signatory_name: "Tharidu abeysekara", signatory_title: "Warehouse Manager", receipt_paper_mm: 80 });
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
    for (const secret of ["B-RCP-", "401.25", "333.75", "4815", "Receipt Test Supplier"]) expect(html, secret).not.toContain(secret);
    if (process.env.E2E_SCREENSHOTS) {
      await page.emulateMedia({ media: "print" });
      const { writeFileSync } = await import("node:fs");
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
      const { writeFileSync } = await import("node:fs");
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
    await expect(receipt.getByTestId("receipt-paid")).toHaveText(formatMoney("0"));
    await expect(receipt.getByTestId("receipt-outstanding")).toHaveText(formatMoney("6730"));
    await expect(receipt.getByTestId("receipt-footer")).toHaveText("Thank you!");

    const html = await (await page.request.get(`/deliveries/${ids.delivery}/receipt`)).text();
    for (const secret of ["B-RCP-", "401.25", "333.75", "4815", "5983.13", "unitCost", "cogs", "Receipt Test Supplier"]) expect(html, secret).not.toContain(secret);
    // RawBT is an Android app: not offered on a desktop browser.
    await expect(page.getByTestId("receipt-rawbt")).toHaveCount(0);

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
      const { writeFileSync } = await import("node:fs");
      writeFileSync(`${process.env.E2E_SCREENSHOTS}/receipt-80mm.pdf`, pdf);
    }
  });

  test("58 mm layout is remembered on this device and the image is at printer resolution", async ({ page }) => {
    await page.addInitScript(() => {
      // Desktop browsers may offer a share sheet; force the "save image" path.
      Object.defineProperty(navigator, "canShare", { value: undefined, configurable: true });
    });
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
    await v(page.getByRole("button", { name: "Share image" })).click();
    const file = await download;
    expect(file.suggestedFilename()).toBe("INV-RCP-0001.png");
    const png = readFileSync(await file.path());
    expect(png.subarray(1, 4).toString()).toBe("PNG");
    expect(png.readUInt32BE(16)).toBe(384); // 58 mm paper = 384 dots at 203 dpi
    expect(png.readUInt32BE(20)).toBeGreaterThan(600);
    if (process.env.E2E_SCREENSHOTS) {
      const { writeFileSync } = await import("node:fs");
      writeFileSync(`${process.env.E2E_SCREENSHOTS}/receipt-58mm-printer.png`, png);
    }
  });

  test("Bluetooth printing sends an ESC/POS raster job to the chosen printer", async ({ page }) => {
    // Simulates the owner's HPRT HM-A200U (58 mm, Bluetooth 4.0 LE): a decoy writable
    // characteristic listed first, the ISSC print characteristic second, and a link that
    // refuses writes longer than 20 bytes.
    await page.addInitScript(() => {
      const sent: number[] = [];
      const decoy: number[] = [];
      const sizes: number[] = [];
      Object.assign(window, { __printed: sent, __decoy: decoy, __sizes: sizes });
      const bytes = (data: Uint8Array) => new Uint8Array(data instanceof ArrayBuffer ? data : data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength));
      const notifyChannel = {
        uuid: "49535343-1e4d-4bd9-ba61-23c647249616",
        properties: { write: true, writeWithoutResponse: true, notify: true },
        writeValueWithoutResponse: async (data: Uint8Array) => void decoy.push(...bytes(data)),
      };
      const printChannel = {
        uuid: "49535343-8841-43f4-a8d4-ecbe34729bb3",
        properties: { write: true, writeWithoutResponse: true, notify: false },
        writeValueWithoutResponse: async (data: Uint8Array) => {
          const b = bytes(data);
          if (b.length > 20) throw new DOMException("GATT operation failed for unknown reason.", "NotSupportedError");
          sizes.push(b.length);
          sent.push(...b);
        },
      };
      const gatt = {
        connected: false,
        async connect() {
          gatt.connected = true;
          return {
            getPrimaryServices: async () => [
              { uuid: "0000180a-0000-1000-8000-00805f9b34fb", getCharacteristics: async () => [] },
              { uuid: "49535343-fe7d-4ae5-8fa9-9fafd205e455", getCharacteristics: async () => [notifyChannel, printChannel] },
            ],
          };
        },
      };
      Object.defineProperty(navigator, "bluetooth", { value: { requestDevice: async () => ({ name: "HM-A200U-2A47", gatt }) }, configurable: true });
    });
    await login(page);
    await page.goto(`/deliveries/${ids.delivery}/receipt`); // new context: the business default (80 mm)
    await expect(v(page.getByTestId("thermal-receipt"))).toHaveAttribute("data-paper", "80");
    await v(page.getByRole("button", { name: "Bluetooth printer" })).click();
    await expect(v(page.getByTestId("receipt-status"))).toHaveText("Sent to HM-A200U-2A47 (58 mm).", { timeout: 60_000 });
    const printed = await page.evaluate(() => {
      const w = window as unknown as { __printed: number[]; __decoy: number[]; __sizes: number[] };
      return { head: w.__printed.slice(0, 10), tail: w.__printed.slice(-3), length: w.__printed.length, decoy: w.__decoy.length, largest: Math.max(...w.__sizes) };
    });
    expect(printed.head).toEqual([0x1b, 0x40, 0x1d, 0x76, 0x30, 0x00, 48, 0, 64, 0]); // reset, raster 384 dots wide (58 mm), 64-row band
    expect(printed.tail).toEqual([0x1b, 0x64, 4]); // feed
    expect(printed.length).toBeGreaterThan(48 * 600);
    expect(printed.decoy).toBe(0); // nothing went to the notification channel
    expect(printed.largest).toBeLessThanOrEqual(20); // fell back to 20-byte writes after the refusal
    // The 58 mm printer switched the receipt to 58 mm and it is remembered on this device.
    await expect(v(page.getByTestId("thermal-receipt"))).toHaveAttribute("data-paper", "58");
    await expect(v(page.getByRole("button", { name: "Print on HM-A200U-2A47" }))).toBeVisible();
  });
});

test.describe("RawBT on Android (58 mm HPRT HM-A200U)", () => {
  const ANDROID_CHROME = "Mozilla/5.0 (Linux; Android 14; SM-A145F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";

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

    // Download PDF: one page as wide as the roll holding the 384-dot printer image.
    const download = page.waitForEvent("download");
    await v(page.getByRole("button", { name: "Download PDF" })).click();
    const file = await download;
    expect(file.suggestedFilename()).toBe("INV-RCP-0001-receipt-58mm.pdf");
    const receiptPdf = readFileSync(await file.path()).toString("latin1");
    expect(receiptPdf.startsWith("%PDF-1.4")).toBe(true);
    expect(receiptPdf).toMatch(/\/MediaBox \[0 0 164\.409 /);
    expect(receiptPdf).toMatch(/\/Width 384 \/Height \d+ \/ColorSpace \/DeviceGray \/BitsPerComponent 1/);
    if (process.env.E2E_SCREENSHOTS) {
      const { writeFileSync } = await import("node:fs");
      writeFileSync(`${process.env.E2E_SCREENSHOTS}/receipt-58mm.pdf`, readFileSync(await file.path()));
      await receipt.screenshot({ path: `${process.env.E2E_SCREENSHOTS}/receipt-58mm-android.png` });
    }
    await context.close();
  });

  test("Print with RawBT hands RawBT the ESC/POS image; no RawBT, no false success, and no accidental second copy", async ({ browser }) => {
    const context = await browser.newContext({ userAgent: ANDROID_CHROME, viewport: { width: 400, height: 860 } });
    const page = await context.newPage();
    await login(page);
    await page.goto(`/deliveries/${ids.delivery}/receipt`);
    await v(page.getByRole("radio", { name: "58 mm" })).click();
    const link = v(page.getByTestId("receipt-rawbt"));
    await expect(link).toHaveAttribute("href", /^intent:base64,/, { timeout: 30_000 });
    await expect(link).toHaveText("Print with RawBT");
    const href = (await link.getAttribute("href"))!;
    const [data, intent] = href.split("#");
    expect(intent).toMatch(/^Intent;scheme=rawbt;package=ru\.a402d\.rawbtprinter;S\.browser_fallback_url=[^;]+;end;$/);
    const fallback = decodeURIComponent(/S\.browser_fallback_url=([^;]+)/.exec(intent)![1]);
    expect(new URL(fallback).pathname + new URL(fallback).search).toBe(`/deliveries/${ids.delivery}/receipt?rawbt=missing`);
    const job = Buffer.from(data.slice("intent:base64,".length), "base64");
    expect([...job.subarray(0, 10)]).toEqual([0x1b, 0x40, 0x1d, 0x76, 0x30, 0x00, 48, 0, 64, 0]); // reset, raster 384 dots (48 mm) wide
    expect([...job.subarray(-3)]).toEqual([0x1b, 0x64, 4]);
    expect(job.length).toBeGreaterThan(48 * 600);

    // Here nothing handles intent: links (as on a phone without RawBT): the page must not claim success.
    await page.evaluate(() => document.addEventListener("click", (e) => (e.target as Element).closest("[data-testid=receipt-rawbt]") && e.preventDefault(), true));
    await link.click();
    await expect(v(page.getByTestId("receipt-status"))).toContainText("RawBT didn't open", { timeout: 10_000 });
    await expect(v(page.getByRole("link", { name: "Get RawBT on Google Play" }))).toHaveAttribute("href", "https://play.google.com/store/apps/details?id=ru.a402d.rawbtprinter");

    // A second tap asks first; declining sends nothing.
    await expect(link).toHaveText("Print again with RawBT");
    let question = "";
    page.once("dialog", (dialog) => {
      question = dialog.message();
      void dialog.dismiss();
    });
    await link.click();
    expect(question).toMatch(/already sent to RawBT at \d{2}:\d{2}\. Print another copy\?/);
    await expect(page.getByTestId("receipt-status")).toHaveCount(0);

    // Accepting, and Android switching to RawBT (the page loses focus): reported as handed over, not as printed.
    page.once("dialog", (dialog) => void dialog.accept());
    await link.click();
    await page.evaluate(() => window.dispatchEvent(new Event("blur")));
    await expect(v(page.getByTestId("receipt-status"))).toContainText(/Sent to RawBT at \d{2}:\d{2} \(58 mm\)\. Check the printed receipt\./, { timeout: 10_000 });

    // Chrome's fallback when RawBT isn't installed.
    await page.goto(`/deliveries/${ids.delivery}/receipt?rawbt=missing`);
    await expect(v(page.getByTestId("receipt-status"))).toContainText("RawBT is not installed on this phone");
    await expect(v(page.getByRole("link", { name: "Get RawBT on Google Play" }))).toBeVisible();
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
      `SELECT (COALESCE((SELECT sum(total_amount - paid_amount - adjusted_amount) FROM deliveries WHERE status = 'POSTED'), 0)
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
