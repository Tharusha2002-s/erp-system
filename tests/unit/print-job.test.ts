import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { rasterJob } from "../../lib/printing/escpos";
import { BUSY_MS, SETTLE_MS, decideTap, initialPrintState, printReducer, printerMayBeBusy, type PrintAction, type PrintState } from "../../lib/printing/print-job";
import { RAWBT_DIRECT_MAX_BASE64, RAWBT_FEED_LINES, bytesToBase64, rawbtRoute } from "../../lib/printing/rawbt";

type Job = { id: number };
const run = (actions: PrintAction<Job>[], from: PrintState<Job> = initialPrintState<Job>()) => actions.reduce(printReducer<Job>, from);
const ready = () => run([{ type: "prepared", attempt: 1, job: { id: 1 } }]);

describe("print job state machine", () => {
  it("prepares, sends, settles as 'sent' (never 'printed') and prepares a fresh job for the next tap", () => {
    let s = initialPrintState<Job>();
    assert.equal(s.phase, "preparing");
    assert.equal(decideTap(s, "print", 0), "ignore"); // nothing to send yet
    s = run([{ type: "prepared", attempt: 1, job: { id: 1 } }], s);
    assert.equal(s.phase, "ready");
    assert.equal(decideTap(s, "print", 1000), "send");
    s = run([{ type: "send", now: 1000 }, { type: "prepare" }], s);
    assert.equal(s.phase, "sending");
    assert.equal(s.job, null); // the sent job is used up
    s = run([{ type: "prepared", attempt: 2, job: { id: 2 } }, { type: "settled", now: 1000 + SETTLE_MS }], s);
    assert.equal(s.phase, "sent");
    assert.equal(s.copies, 1);
    assert.deepEqual(s.job, { id: 2 }); // fresh job, new id
  });

  it("ignores an accidental double tap", () => {
    const s = run([{ type: "send", now: 5000 }, { type: "prepare" }, { type: "prepared", attempt: 2, job: { id: 2 } }], ready());
    assert.equal(decideTap(s, "print", 5000 + 300), "ignore");
    assert.equal(decideTap(s, "retry", 5000 + SETTLE_MS - 1), "ignore");
  });

  it("another copy needs a second tap (no pop-up); Retry sends at once", () => {
    let s = run([{ type: "send", now: 0 }, { type: "prepare" }, { type: "settled", now: SETTLE_MS }, { type: "prepared", attempt: 2, job: { id: 2 } }], ready());
    assert.equal(s.phase, "sent");
    assert.equal(decideTap(s, "retry", 10_000), "send");
    assert.equal(decideTap(s, "copy", 10_000), "confirm");
    s = run([{ type: "ask-copy" }], s);
    assert.equal(decideTap(s, "copy", 10_500), "send");
    s = run([{ type: "cancel-copy" }], s);
    assert.equal(decideTap(s, "copy", 11_000), "confirm");
  });

  it("is never stuck: a hand-off always settles, a failure offers retry, a late old result is ignored", () => {
    let s = run([{ type: "send", now: 0 }, { type: "prepare" }], ready());
    // Long after the tap the hand-off counts as done even if nothing else happened.
    assert.equal(decideTap({ ...s, job: { id: 9 } }, "print", SETTLE_MS + 1), "send");
    s = run([{ type: "prepare-failed", attempt: 2, error: "boom" }], s);
    assert.equal(s.phase, "failed");
    assert.equal(s.error, "boom");
    s = run([{ type: "prepare" }], s); // Retry
    assert.equal(s.phase, "preparing");
    assert.equal(s.attempt, 3);
    s = run([{ type: "prepared", attempt: 2, job: { id: 2 } }], s); // stale
    assert.equal(s.job, null);
    s = run([{ type: "prepared", attempt: 3, job: { id: 3 } }], s);
    assert.equal(s.phase, "ready");
  });

  it("a cancelled share sends nothing and keeps the page usable", () => {
    const s = run([{ type: "send", now: 0 }, { type: "prepare" }, { type: "cancelled" }], ready());
    assert.equal(s.copies, 0);
    assert.equal(s.phase, "preparing");
    assert.equal(run([{ type: "prepared", attempt: 2, job: { id: 2 } }], s).phase, "ready");
  });

  it("warns that the printer may still be busy shortly after a copy", () => {
    const s = run([{ type: "send", now: 0 }, { type: "settled", now: 1000 }], ready());
    assert.equal(printerMayBeBusy(s, 1000 + BUSY_MS - 1), true);
    assert.equal(printerMayBeBusy(s, 1000 + BUSY_MS + 1), false);
  });
});

/** Decodes an ESC/POS raster job: the rows of every GS v 0 band, in order, plus what follows the last band. */
function decode(job: Uint8Array) {
  let i = 0;
  assert.deepEqual([...job.subarray(0, 2)], [0x1b, 0x40], "starts with ESC @");
  i = 2;
  const rows: Uint8Array[] = [];
  let width = 0;
  while (job[i] === 0x1d && job[i + 1] === 0x76 && job[i + 2] === 0x30) {
    const bytes = job[i + 4] + job[i + 5] * 256;
    const height = job[i + 6] + job[i + 7] * 256;
    width = bytes * 8;
    for (let r = 0; r < height; r++) rows.push(job.subarray(i + 8 + r * bytes, i + 8 + (r + 1) * bytes));
    i += 8 + bytes * height;
  }
  return { width, rows, tail: [...job.subarray(i)] };
}

describe("ESC/POS raster job is complete", () => {
  // A bitmap whose every row is different (row number in the first two bytes), so a
  // missing, duplicated or reordered row would be detected.
  const bitmap = (height: number) => {
    const bits = new Uint8Array(48 * height);
    for (let y = 0; y < height; y++) {
      bits[y * 48] = y >> 8;
      bits[y * 48 + 1] = y & 0xff;
      bits[y * 48 + 47] = 0xff; // ink at the right edge: full 384-dot width used
    }
    return bits;
  };
  for (const height of [1, 63, 64, 65, 1300, 2400, 3600, 6000]) {
    it(`${height} rows: every row exactly once, in order, 384 dots wide, then the feed`, () => {
      const bits = bitmap(height);
      const { width, rows, tail } = decode(rasterJob(bits, 384, height, { feedLines: RAWBT_FEED_LINES }));
      assert.equal(width, 384);
      assert.equal(rows.length, height);
      rows.forEach((row, y) => assert.deepEqual(row, bits.subarray(y * 48, (y + 1) * 48), `row ${y}`));
      assert.deepEqual(tail, [0x1b, 0x64, RAWBT_FEED_LINES]);
    });
  }
});

describe("RawBT route by size", () => {
  it("short receipts go inside the link; long ones as a picture file (Android's Intent size limit)", () => {
    const sizeOf = (rows: number) => bytesToBase64(rasterJob(new Uint8Array(48 * rows), 384, rows)).length;
    assert.equal(rawbtRoute(sizeOf(1300)), "direct"); // a typical receipt (16 cm)
    assert.equal(rawbtRoute(sizeOf(2300)), "direct");
    assert.equal(rawbtRoute(sizeOf(2400)), "picture"); // ~30 cm and longer
    assert.equal(rawbtRoute(RAWBT_DIRECT_MAX_BASE64), "direct");
    assert.equal(rawbtRoute(RAWBT_DIRECT_MAX_BASE64 + 1), "picture");
    // In the Intent each character is 2 bytes: the direct ceiling stays far below Binder's 1 MB.
    assert.ok(RAWBT_DIRECT_MAX_BASE64 * 2 <= 300_000);
  });
});
