import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { strFromU8, unzipSync } from "fflate";
import type { CustomerInvoice } from "../../lib/deliveries/queries";
import { buildXlsx, columnName, excelDate, xlsxFileName } from "../../lib/export/xlsx";
import { PRINT_DOTS, chunks, rasterJob, toMonochrome, trimBottom } from "../../lib/printing/escpos";
import { rawbtUrl, toBase64 } from "../../lib/printing/rawbt";
import { receiptDataOf } from "../../lib/printing/receipt-data";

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

describe("RawBT hand-off", () => {
  it("builds a rawbt:base64 link that decodes back to the exact job", () => {
    const job = rasterJob(new Uint8Array(48 * 3).fill(0xaa), 384, 3);
    const url = rawbtUrl(job);
    assert.ok(url.startsWith("rawbt:base64,"));
    assert.deepEqual([...Buffer.from(url.slice("rawbt:base64,".length), "base64")], [...job]);
  });

  it("encodes jobs larger than one slice", () => {
    const big = new Uint8Array(100_000).map((_, i) => i % 256);
    assert.deepEqual([...Buffer.from(toBase64(big), "base64")], [...big]);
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
        rows: [[{ t: "text", v: "සබන් & <Soap>" }, { t: "number", v: 1517.08, style: "money" }, { t: "date", v: "2026-12-23" }]],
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
    status: "POSTED",
    business: { name: "Abeysekara Distributors", address: null, phone: "077 000 0000", email: null, registrationNo: null, footerNote: null, logoUrl: null, signatoryName: "Tharidu abeysekara", signatoryTitle: "Warehouse Manager", receiptPaperMm: 58 },
    showShopProfit: true,
    shop: { name: "Saman Stores", ownerName: "Saman Perera", phone: "071 111 1111", address: "12 Main Street, Kandy" },
    lines: [
      { productId: "p1", displayName: "සබන්", nameEn: "Soap", unit: "Piece", unitSymbol: "pcs", quantity: "10.000", distributorPrice: "150.00", retailPrice: "175.00", lineTotal: "1500.00", shopProfit: "250.00" },
      { productId: "p1", displayName: "සබන්", nameEn: "Soap", unit: "Piece", unitSymbol: "pcs", quantity: "10.000", distributorPrice: "150.00", retailPrice: "175.00", lineTotal: "1500.00", shopProfit: "250.00" },
      { productId: "p2", displayName: "Rice", nameEn: "Rice", unit: "Kilogram", unitSymbol: "kg", quantity: "2.500", distributorPrice: "333.33", retailPrice: "360.00", lineTotal: "833.33", shopProfit: "66.68" },
    ],
    total: "3833.33",
    shopProfit: "566.68",
    paid: "1000.00",
    adjusted: "0.00",
    outstanding: "2833.33",
    paymentStatus: "PARTIALLY_PAID",
    note: null,
    currency: "LKR",
  };
  it("follows the design: dd/mm/yyyy, merged rows, totals, signature block, default footer", () => {
    const r = receiptDataOf(invoice);
    assert.equal(r.date, "10/05/2026");
    assert.equal(r.paper, 58);
    assert.deepEqual(r.rows, [
      { name: "සබන්", qty: "20", unit: "pcs", unitPrice: "150.00", retailPrice: "175.00", total: "3,000.00" },
      { name: "Rice", qty: "2.5", unit: "kg", unitPrice: "333.33", retailPrice: "360.00", total: "833.33" },
    ]);
    assert.equal(r.total, "Rs. 3,833.33");
    assert.equal(r.paid, "Rs. 1,000.00");
    assert.equal(r.outstanding, "Rs. 2,833.33");
    assert.equal(r.business.footer, "Thank you!");
    assert.equal(r.business.signatoryTitle, "Warehouse Manager");
  });
  it("carries no cost, batch or profit field", () => {
    const json = JSON.stringify(receiptDataOf(invoice));
    for (const word of ["cost", "batch", "profit", "cogs"]) assert.doesNotMatch(json, new RegExp(word, "i"));
  });
});
