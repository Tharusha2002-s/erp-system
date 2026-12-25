import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { fileNameFrom, safeFileName } from "../../lib/native/files";
import { bleChunkSize, paperForPrinter, pickPrintCharacteristic, webChunkSize } from "../../lib/printing/bluetooth";
import { serverUrlFor } from "../../scripts/android";

describe("Android build: which site the app loads", () => {
  it("release builds need the public HTTPS address", () => {
    assert.equal(serverUrlFor("release", "https://erp.example.lk"), "https://erp.example.lk");
    assert.equal(serverUrlFor("release", "https://erp.example.lk/"), "https://erp.example.lk");
    for (const bad of [undefined, "", "http://erp.example.lk", "https://localhost:3000", "https://192.168.1.20", "https://10.0.0.5", "https://172.20.1.1", "https://shop.local", "https://erp.example.lk/app", "https://erp.example.lk/?x=1"]) {
      assert.throws(() => serverUrlFor("release", bad), Error, String(bad));
    }
  });

  it("debug builds default to the local test server and allow plain HTTP only for localhost", () => {
    assert.equal(serverUrlFor("debug", undefined), "http://localhost:3100");
    assert.equal(serverUrlFor("debug", "https://staging.example.lk"), "https://staging.example.lk");
    assert.throws(() => serverUrlFor("debug", "http://192.168.1.20:3000"));
  });
});

describe("Bluetooth printing in the app", () => {
  it("sizes each write to the negotiated MTU (payload = MTU - 3)", () => {
    assert.equal(bleChunkSize(23, true), 20); // Android default link
    assert.equal(bleChunkSize(185, true), 180);
    assert.equal(bleChunkSize(512, true), 180); // capped like the browser path
    assert.equal(bleChunkSize(512, false), 100);
    assert.equal(bleChunkSize(0, true), 20);
  });

  it("uses 20-byte writes in the Android browser (longer values are silently cut there)", () => {
    assert.equal(webChunkSize("Mozilla/5.0 (Linux; Android 14; SM-A155F) Chrome/131.0 Mobile", true), 20);
    assert.equal(webChunkSize("Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0", true), 180);
    assert.equal(webChunkSize("Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0", false), 100);
  });

  it("sends to the print characteristic, not a settings / notification one", () => {
    const pick = pickPrintCharacteristic([
      { uuid: "0000180a-0000-1000-8000-00805f9b34fb", characteristics: [{ uuid: "00002a29-0000-1000-8000-00805f9b34fb", write: true, writeWithoutResponse: false }] },
      {
        uuid: "49535343-fe7d-4ae5-8fa9-9fafd205e455",
        characteristics: [
          { uuid: "49535343-1e4d-4bd9-ba61-23c647249616", write: true, writeWithoutResponse: true, notify: true },
          { uuid: "49535343-8841-43f4-a8d4-ecbe34729bb3", write: true, writeWithoutResponse: true },
        ],
      },
    ]);
    assert.deepEqual(pick, { service: 1, characteristic: 1 });
    // Unknown printer: a writable characteristic without notify wins; nothing writable = null.
    assert.deepEqual(pickPrintCharacteristic([{ characteristics: [{ write: true, writeWithoutResponse: false, notify: true }, { write: false, writeWithoutResponse: true }] }]), { service: 0, characteristic: 1 });
    assert.equal(pickPrintCharacteristic([{ characteristics: [{ write: false, writeWithoutResponse: false, notify: true }] }]), null);
  });

  it("knows the paper width of common portable printers from the Bluetooth name", () => {
    assert.equal(paperForPrinter("HM-A200U-2A47"), 58); // HPRT HM-A200U
    assert.equal(paperForPrinter("MA200U-2A47"), 58);
    assert.equal(paperForPrinter("MPT-II"), 58);
    assert.equal(paperForPrinter("HM-A300-1B2C"), 80);
    assert.equal(paperForPrinter("Printer001"), null);
    assert.equal(paperForPrinter(null), null);
  });
});

describe("files shared from the app", () => {
  it("takes the name from Content-Disposition and keeps it safe", () => {
    assert.equal(fileNameFrom('attachment; filename="sales-detail_2026-12-01_2026-12-24.csv"', "export"), "sales-detail_2026-12-01_2026-12-24.csv");
    assert.equal(fileNameFrom(null, "export"), "export");
    assert.equal(safeFileName("../../etc/passwd"), "-..-etc-passwd"); // no path separators, no leading dot
    assert.equal(safeFileName('a:b*c?"d<e>f|g'), "a-b-c-d-e-f-g");
    assert.equal(safeFileName("..."), "file");
    assert.ok(safeFileName("x".repeat(500)).length <= 120);
  });
});
