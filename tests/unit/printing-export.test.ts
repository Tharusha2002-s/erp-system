import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { strFromU8, unzipSync } from "fflate";
import type { CustomerInvoice } from "../../lib/deliveries/queries";
import { buildXlsx, columnName, excelDate, xlsxFileName } from "../../lib/export/xlsx";
import { PRINT_DOTS, chunks, rasterJob, toMonochrome, trimBottom } from "../../lib/printing/escpos";
import { RAWBT_PACKAGE, bytesToBase64, isAndroid, rawbtIntentUrl, rawbtUri } from "../../lib/printing/rawbt";
import { businessContact, orderReceiptDataOf, receiptDataOf, receiptProblem } from "../../lib/printing/receipt-data";
import { webFontNames, wrap } from "../../lib/printing/receipt-canvas";
import { receiptPdf } from "../../lib/printing/receipt-pdf";

describe("ESC/POS raster", () => {
  it("printable widths at 203 dpi", () => {
    assert.equal(PRINT_DOTS[58], 384);
    assert.equal(PRINT_DOTS[80], 576);
  });

  it("packs dark pixels as 1 bits, MSB first; transparent is white", () => {
    const width = 8;
    const rgba = new Uint8ClampedArray(width * 2 * 4).fill(255);
    const set = (x: number, y: number, r: number, a = 255) => rgba.set([r, r, r, a], (y * width + x) * 4);
    set(0, 0, 0); // black
    set(7, 0, 100); // dark grey -> black
    set(3, 1, 200); // light grey -> white
    set(4, 1, 0, 0); // transparent -> white
    const bits = toMonochrome(rgba, width, 2);
    assert.deepEqual([...bits], [0b1000_0001, 0]);
    assert.throws(() => toMonochrome(new Uint8ClampedArray(40), 10, 1), /multiple of 8/);
  });

  it("trims blank rows at the bottom", () => {
    const bits = new Uint8Array([0xff, 0, 0, 0, 0]);
    assert.equal(trimBottom(bits, 1, 5, 2), 3);
    assert.equal(trimBottom(new Uint8Array(3), 1, 3), 0);
  });

  it("reset, GS v 0 bands with width and height, then feed", () => {
    const width = 576;
    const height = 300;
    const job = rasterJob(new Uint8Array((width / 8) * height), width, height, { band: 128, feedLines: 4 });
    assert.deepEqual([...job.subarray(0, 2)], [0x1b, 0x40]);
    assert.deepEqual([...job.subarray(2, 10)], [0x1d, 0x76, 0x30, 0x00, 72, 0, 128, 0]); // 72 bytes per row, 128 rows
    const headers = [];
    for (let i = 0; i < job.length - 7; i++) if (job[i] === 0x1d && job[i + 1] === 0x76 && job[i + 2] === 0x30) headers.push(job[i + 6]);
    assert.deepEqual(headers, [128, 128, 44]);
    assert.deepEqual([...job.subarray(job.length - 3)], [0x1b, 0x64, 4]);
    assert.equal(job.length, 2 + 3 * 8 + 72 * 300 + 3);
  });

  it("splits a job into write-sized chunks", () => {
    const parts = chunks(new Uint8Array(450), 180);
    assert.deepEqual(
      parts.map((p) => p.length),
      [180, 180, 90],
    );
  });
});

describe("Excel writer", () => {
  it("column names and date serials", () => {
    assert.deepEqual([0, 25, 26, 27, 701, 702].map(columnName), ["A", "Z", "AA", "AB", "ZZ", "AAA"]);
    assert.equal(excelDate("1900-03-01"), 61);
    assert.equal(excelDate("2026-12-23"), 46379);
  });

  it("builds a valid workbook: numbers stay numbers, text is escaped, Sinhala kept", () => {
    const bytes = buildXlsx([
      {
        name: "Profit/loss: Dec [2026]",
        heading: ["Profit and loss", "ABEYSEKARA DISTRIBUTORS"],
        columns: [{ label: "Product" }, { label: "Sales", width: 16 }, { label: "Date" }],
        rows: [
          [
            { t: "text", v: "සබන් & <Soap>" },
            { t: "number", v: 1517.08, style: "money" },
            { t: "date", v: "2026-12-23" },
          ],
        ],
        totals: [{ t: "text", v: "Total" }, { t: "number", v: 1517.08, style: "money" }, null],
        summary: [{ label: "Net profit", value: { t: "number", v: -20.5, style: "money" }, bold: true }],
      },
    ]);
    const files = unzipSync(bytes);
    assert.ok(files["[Content_Types].xml"] && files["xl/workbook.xml"] && files["xl/styles.xml"] && files["xl/worksheets/sheet1.xml"]);
    const workbook = strFromU8(files["xl/workbook.xml"]);
    assert.match(workbook, /<sheet name="Profit loss  Dec  2026"/); // forbidden characters replaced, trimmed
    const sheet = strFromU8(files["xl/worksheets/sheet1.xml"]);
    assert.match(sheet, /සබන් &amp; &lt;Soap&gt;/);
    assert.match(sheet, /<c r="B5" s="2"><v>1517.08<\/v><\/c>/); // header on row 4, data row 5, money style
    assert.match(sheet, /<c r="C5" s="4"><v>46379<\/v><\/c>/); // a real date
    assert.match(sheet, /<c r="B6" s="3"><v>1517.08<\/v><\/c>/); // bold money total
    assert.match(sheet, /<v>-20.5<\/v>/);
    assert.match(sheet, /state="frozen"/);
  });

  it("safe file names", () => {
    assert.equal(xlsxFileName("Profit and loss", "2026-12-01", "2026-12-23"), "profit-and-loss_2026-12-01_2026-12-23.xlsx");
    assert.equal(xlsxFileName("Statement Saman Stores/Kandy", ""), "statement-saman-stores-kandy.xlsx");
  });
});

describe("thermal receipt data", () => {
  const invoice: CustomerInvoice = {
    number: "INV-2026-000012",
    date: "2026-05-10",
    issuedAt: "2026-05-10T03:35:00.000Z", // 09:05 in Colombo (UTC+5:30)
    timezone: "Asia/Colombo",
    status: "POSTED",
    business: {
      name: "Abeysekara Distributors",
      address: "5 Lake Road, Kandy",
      phone: "077 000 0000",
      email: null,
      registrationNo: null,
      footerNote: null,
      logoUrl: null,
      signatoryName: "Tharidu abeysekara",
      signatoryTitle: "Warehouse Manager",
      receiptPaperMm: 58,
    },
    showShopProfit: true,
    shop: { name: "Saman Stores", ownerName: "Saman Perera", phone: "071 111 1111", address: "12 Main Street, Kandy" },
    lines: [
      {
        productId: "p1",
        displayName: "සබන්",
        nameEn: "Soap",
        unit: "Piece",
        unitSymbol: "pcs",
        quantity: "10.000",
        distributorPrice: "150.00",
        retailPrice: "175.00",
        lineTotal: "1500.00",
        shopProfit: "250.00",
      },
      {
        productId: "p1",
        displayName: "සබන්",
        nameEn: "Soap",
        unit: "Piece",
        unitSymbol: "pcs",
        quantity: "10.000",
        distributorPrice: "150.00",
        retailPrice: "175.00",
        lineTotal: "1500.00",
        shopProfit: "250.00",
      },
      {
        productId: "p2",
        displayName: "Rice",
        nameEn: "Rice",
        unit: "Kilogram",
        unitSymbol: "kg",
        quantity: "2.500",
        distributorPrice: "333.33",
        retailPrice: "360.00",
        lineTotal: "833.33",
        shopProfit: "66.68",
      },
    ],
    total: "3833.33",
    shopProfit: "566.68",
    paid: "1000.00",
    adjusted: "0.00",
    outstanding: "2833.33",
    previousBalance: "0.00",
    balanceDue: "2833.33",
    paymentSummary: null,
    orderNumber: null,
    orderDate: null,
    pending: false,
    deliveredOn: null,
    paymentMethod: null,
    paymentStatus: "PARTIALLY_PAID",
    note: null,
    currency: "LKR",
  };
  it("adds the previous balance and the total outstanding only when the shop owed money before", () => {
    assert.equal(receiptDataOf(invoice).balance, null); // nothing owed before: the receipt stays as it was
    const owing = receiptDataOf({ ...invoice, previousBalance: "5000.00", balanceDue: "7833.33" });
    assert.deepEqual(owing.balance, { previous: "Rs. 5,000.00", totalDue: "Rs. 7,833.33" });
    assert.equal(owing.outstanding, "Rs. 2,833.33"); // this invoice's own outstanding is unchanged
    // A void invoice never shows a balance.
    assert.equal(receiptDataOf({ ...invoice, status: "VOIDED", previousBalance: null, balanceDue: null }).balance, null);
    assert.equal(receiptDataOf({ ...invoice, status: "VOIDED", previousBalance: "5000.00", balanceDue: "5000.00" }).balance, null);
  });
  it("follows the design: dd/mm/yyyy, merged rows, totals, signature block, default footer", () => {
    const r = receiptDataOf(invoice);
    assert.equal(r.date, "10/05/2026");
    assert.equal(r.paper, 58);
    assert.deepEqual(r.rows, [
      { name: "සබන්", qty: "20", unit: "pcs", unitPrice: "150.00", retailPrice: "175.00", total: "3,000.00" },
      { name: "Rice", qty: "2.5", unit: "kg", unitPrice: "333.33", retailPrice: "360.00", total: "833.33" },
    ]);
    assert.equal(r.total, "Rs. 3,833.33");
    assert.equal(r.productCount, 2); // product lines on the invoice (two soap allocations are one line), never the quantity 22.5
    assert.equal(r.paid, "Rs. 1,000.00");
    assert.equal(r.outstanding, "Rs. 2,833.33");
    assert.equal(r.business.footer, "Thank you!");
    assert.equal(r.business.signatoryTitle, "Warehouse Manager");
  });
  it("adds contact, time, payment status and the shop's own margin", () => {
    const r = receiptDataOf(invoice);
    assert.equal(r.time, "09:05");
    assert.equal(r.paymentStatus, "Partially paid");
    assert.equal(r.shopMargin, "Rs. 566.68");
    assert.deepEqual(businessContact(r), ["5 Lake Road, Kandy", "Tel: 077 000 0000"]);
    // Settings can hide the shop margin; a void invoice shows none and says Void.
    assert.equal(receiptDataOf({ ...invoice, showShopProfit: false }).shopMargin, null);
    const voided = receiptDataOf({ ...invoice, status: "VOIDED" });
    assert.equal(voided.shopMargin, null);
    assert.equal(voided.paymentStatus, "Void");
  });
  it("carries no cost, batch, COGS or company-profit field", () => {
    const r = receiptDataOf(invoice);
    const json = JSON.stringify(r);
    for (const word of ["cost", "batch", "cogs", "gross", "supplier", "buying"]) assert.doesNotMatch(json, new RegExp(word, "i"));
    // The only profit-like figure is the shop's own estimated margin, exactly the invoice's shopProfit.
    // "balance" is the shop's own previous balance and total outstanding: shop-facing, not internal.
    // "summary" (T132) is the delivery visit's payment summary: what the shop owed, paid and owes.
    assert.deepEqual(Object.keys(r).sort(), ["balance", "business", "date", "note", "number", "outstanding", "paid", "paper", "paymentStatus", "productCount", "rows", "shop", "shopMargin", "summary", "time", "total", "voided"]);
  });
  it("prints the delivery's payment summary instead of the older balance lines (T132)", () => {
    const summary = { previous: "5000.00", total: "3833.33", payable: "8833.33", received: "6000.00", unpaid: "0.00", final: "2833.33" };
    const r = receiptDataOf({ ...invoice, previousBalance: "5000.00", balanceDue: "7833.33", paymentSummary: summary });
    assert.equal(r.balance, null);
    assert.deepEqual(r.summary, { previous: "Rs. 5,000.00", total: "Rs. 3,833.33", payable: "Rs. 8,833.33", received: "Rs. 6,000.00", unpaid: "Rs. 0.00", final: "Rs. 2,833.33", method: null });
    // T134: how the money received at delivery was paid.
    assert.equal(receiptDataOf({ ...invoice, paymentSummary: summary, paymentMethod: "BANK_TRANSFER" }).summary?.method, "Bank transfer");
  });
  it("an order confirmation (T134): per batch with retail prices and the shop margin; no payment or balance lines", () => {
    const order = {
      id: "0190a000-0000-7000-8000-00000000d001",
      number: "ORD-2026-000001",
      invoiceNumber: "INV-2026-000100",
      date: "2026-12-29",
      issuedAt: "2026-12-29T04:00:00.000Z",
      timezone: "Asia/Colombo",
      state: "PENDING_DELIVERY" as const,
      business: { ...invoice.business, registrationNo: null, logoUrl: null, receiptPaperMm: 80 as const },
      showShopMargin: true,
      shop: invoice.shop,
      lines: [
        { id: "l1", displayName: "සබන්", nameEn: "Soap", sku: "SOAP-1", batch: "B-2026-000053", unit: "Packet", unitSymbol: "pkt", quantity: "2", price: "760.00", retailPrice: "1000.00", lineTotal: "1520.00", shopMargin: "480.00" },
      ],
      products: 1,
      quantity: "2",
      total: "1520.00",
      shopMargin: "480.00",
      note: null,
      currency: "LKR",
    };
    const r = orderReceiptDataOf(order);
    assert.equal(r.kind, "order");
    assert.equal(r.total, "Rs. 1,520.00");
    assert.equal(r.quantityTotal, "2");
    assert.equal(r.paid, "");
    assert.equal(r.outstanding, "");
    assert.equal(r.balance, null);
    assert.equal(r.summary, null);
    assert.equal(r.shopMargin, "Rs. 480.00");
    assert.equal(r.rows[0].retailPrice, "1,000.00");
    assert.match(r.rows[0].name, /SOAP-1 · B-2026-000053/);
    assert.match(r.business.footer, /sales invoice is given on delivery/i);
    assert.equal(receiptProblem(r), null);
    // No buying price, cost or profit can reach it: the confirmation has none.
    assert.equal(JSON.stringify(r).includes("750"), false);
    assert.equal(orderReceiptDataOf({ ...order, state: "CANCELLED" }).voided, true);
    assert.equal(orderReceiptDataOf({ ...order, showShopMargin: false }).shopMargin, null);
  });
  it("refuses an empty or broken receipt", () => {
    const r = receiptDataOf(invoice);
    assert.equal(receiptProblem(r), null);
    assert.equal(receiptProblem({ ...r, rows: [] }), "The invoice has no items to print.");
    assert.match(receiptProblem({ ...r, rows: [{ ...r.rows[0], name: " " }] })!, /missing its name/);
    assert.match(receiptProblem({ ...r, total: "" })!, /totals are missing/);
  });
});

describe("receipt text lines", () => {
  const ctx = { measureText: (t: string) => ({ width: t.length * 10 }) } as unknown as Parameters<typeof wrap>[0]; // 10 px per character
  it("keeps the footer's own line breaks (e.g. a phone number under the thank-you)", () => {
    assert.deepEqual(wrap(ctx, "Thank you!\n077 000 1234", 300), ["Thank you!", "077 000 1234"]);
  });
  it("still wraps a long line at the paper width", () => {
    assert.deepEqual(wrap(ctx, "Thank you for your business", 120), ["Thank you", "for your", "business"]);
  });
});

describe("receipt fonts", () => {
  it("asks only for the site's web fonts, never next/font's local-Arial fallbacks (missing on Android)", () => {
    assert.deepEqual(webFontNames(["'Geist', 'Geist Fallback'", "'Noto Sans Sinhala', 'Noto Sans Sinhala Fallback'"]), ["Geist", "Noto Sans Sinhala"]);
    assert.deepEqual(webFontNames(["", '"Geist"']), ["Geist"]);
  });
});

describe("RawBT hand-off", () => {
  const job = rasterJob(new Uint8Array(48 * 2).fill(0xff), 384, 2);
  const base64 = bytesToBase64(job);
  it("sends the raw ESC/POS bytes as standard base64", () => {
    assert.deepEqual([...Buffer.from(base64, "base64")], [...job]);
    assert.equal(bytesToBase64(new Uint8Array(70_000).fill(7)), Buffer.alloc(70_000, 7).toString("base64")); // larger than one chunk
  });
  it("uses RawBT's rawbt:base64 URI in the app and a Chrome intent link with a fallback in the browser", () => {
    assert.equal(rawbtUri(base64), `rawbt:base64,${base64}`);
    const url = rawbtIntentUrl(base64, "https://erp.example/deliveries/x/receipt?rawbt=missing");
    assert.equal(url, `intent:base64,${base64}#Intent;scheme=rawbt;package=${RAWBT_PACKAGE};S.browser_fallback_url=https%3A%2F%2Ferp.example%2Fdeliveries%2Fx%2Freceipt%3Frawbt%3Dmissing;end;`);
    assert.equal(RAWBT_PACKAGE, "ru.a402d.rawbtprinter");
    assert.doesNotMatch(url.split("#")[0], /[#\s]/);
  });
  it("is offered on Android only", () => {
    assert.equal(isAndroid("Mozilla/5.0 (Linux; Android 14; SM-A145F) Chrome/131.0 Mobile"), true);
    assert.equal(isAndroid("Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0"), false);
  });
});

describe("thermal receipt PDF", () => {
  const width = 384;
  const height = 800; // 100 mm of receipt
  const bits = new Uint8Array((width / 8) * height);
  bits[0] = 0x80;
  const pdf = receiptPdf(bits, width, height, 58, "INV-1 receipt");
  const text = Buffer.from(pdf).toString("latin1");
  it("is one page exactly 58 mm wide holding the 48 mm, 203 dpi printer image", () => {
    assert.equal(text.slice(0, 8), "%PDF-1.4");
    assert.match(text, /\/Count 1 /);
    const box = /\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/.exec(text)!;
    assert.ok(Math.abs(Number(box[1]) - (58 * 72) / 25.4) < 0.01, "page width = 58 mm");
    assert.ok(Math.abs(Number(box[2]) - ((100 + 4) * 72) / 25.4) < 0.01, "page height = receipt + 2 mm margins");
    assert.match(text, /\/Width 384 \/Height 800 \/ColorSpace \/DeviceGray \/BitsPerComponent 1 \/Decode \[1 0\]/);
    const cm = /q ([\d.]+) 0 0 ([\d.]+) ([\d.]+) ([\d.]+) cm/.exec(text)!;
    assert.ok(Math.abs(Number(cm[1]) - (48 * 72) / 25.4) < 0.01, "image is 48 mm wide");
    assert.ok(Math.abs(Number(cm[3]) - (5 * 72) / 25.4) < 0.01, "5 mm side margins");
  });
  it("has a valid cross-reference table", () => {
    const xref = Number(/startxref\n(\d+)/.exec(text)![1]);
    assert.equal(text.slice(xref, xref + 4), "xref");
    const offsets = [...text.slice(xref).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
    assert.equal(offsets.length, 6);
    offsets.forEach((o, i) => assert.equal(text.slice(o, o + `${i + 1} 0 obj`.length), `${i + 1} 0 obj`));
    assert.ok(text.endsWith("%%EOF\n"));
  });
  it("rejects a broken image", () => {
    assert.throws(() => receiptPdf(bits, 383, height, 58, "x"), /Invalid/);
    assert.throws(() => receiptPdf(bits.subarray(0, 10), width, height, 58, "x"), /incomplete/);
  });
});
