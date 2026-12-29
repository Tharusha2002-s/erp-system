import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { outstandingOf, validateGrn, type ReceivableLine } from "../../lib/grn/validation";
import { canCancel, canEditLines, canReceive, deriveReceiptStatus } from "../../lib/purchases/rules";
import { utcToZonedLocal, zonedDayRange, zonedLocalToUtc } from "../../lib/time";

const SOAP: ReceivableLine = { id: "0190a000-0000-7000-8000-0000000000a1", quantity: "24", receivedQuantity: "0", closedQuantity: "0", unitCost: "208.3333", allowsDecimal: false };
const RICE: ReceivableLine = { id: "0190a000-0000-7000-8000-0000000000b2", quantity: "10", receivedQuantity: "6", closedQuantity: "0", unitCost: "150.0000", allowsDecimal: true };
const REQUEST = "0190a000-0000-7000-8000-00000000cafe";
const NOW = new Date("2026-12-23T09:00:00Z");

function run(lines: unknown[], fields: Record<string, string> = {}, context: Partial<{ lines: ReceivableLine[]; receivedAt: Date | null }> = {}) {
  const data = new FormData();
  data.set("requestId", REQUEST);
  data.set("lines", JSON.stringify(lines));
  data.set("adjustPayable", "on");
  for (const [k, v] of Object.entries(fields)) data.set(k, v);
  return validateGrn(data, {
    lines: context.lines ?? [SOAP, RICE],
    receivedAt: "receivedAt" in context ? context.receivedAt! : new Date("2026-12-23T08:00:00Z"),
    now: NOW,
    purchaseDay: new Date("2026-12-20T00:00:00Z"),
  });
}
const line = (id: string, received: string, extra: Partial<{ damaged: string; rejected: string; closeLine: boolean; note: string }> = {}) => ({
  purchaseLineId: id,
  received,
  damaged: extra.damaged ?? "0",
  rejected: extra.rejected ?? "0",
  closeLine: extra.closeLine ?? false,
  note: extra.note ?? "",
});

describe("GRN quantities", () => {
  it("full delivery: everything outstanding accepted at the batch cost", () => {
    const result = run([line(SOAP.id, "24"), line(RICE.id, "4")]);
    assert.equal(result.ok, true);
    if (!result.ok) return;
    const [soap, rice] = result.value.lines;
    assert.deepEqual([soap.expected, soap.received, soap.accepted, soap.short, soap.acceptedValue], ["24.000", "24.000", "24.000", "0.000", "5000.00"]);
    assert.deepEqual([rice.expected, rice.accepted, rice.acceptedValue], ["4.000", "4.000", "600.00"]); // only 4 of 10 were outstanding
  });

  it("partial delivery with damaged and rejected goods: only accepted goes to stock", () => {
    const result = run([line(SOAP.id, "20", { damaged: "2", rejected: "1", note: "2 crushed, 1 wrong flavour" })]);
    assert.equal(result.ok, true);
    if (!result.ok) return;
    const [soap] = result.value.lines;
    assert.deepEqual(
      [soap.received, soap.accepted, soap.damaged, soap.rejected, soap.short, soap.acceptedValue, soap.rejectedValue, soap.closedValue],
      ["20.000", "17.000", "2.000", "1.000", "4.000", "3541.67", "625.00", "0.00"],
    );
    assert.equal(soap.note, "2 crushed, 1 wrong flavour");
  });

  it("closing a short line values the shortfall; nothing-arrived lines can be closed too", () => {
    const result = run([line(SOAP.id, "20", { closeLine: true }), line(RICE.id, "0", { closeLine: true })]);
    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.deepEqual(result.value.lines.map((l) => [l.short, l.closesLine, l.closedValue]), [
      ["4.000", true, "833.33"],
      ["4.000", true, "600.00"],
    ]);
  });

  it("lines left empty aren't part of the delivery", () => {
    const result = run([line(SOAP.id, "5"), line(RICE.id, "")]);
    assert.equal(result.ok, true);
    if (result.ok) assert.equal(result.value.lines.length, 1);
  });

  it("rejects over-receiving, bad numbers and impossible splits", () => {
    const result = run([line(SOAP.id, "25"), line(RICE.id, "4.5")]);
    assert.equal(result.ok, false);
    if (result.ok) return;
    assert.match(result.errors["lines.0.received"][0], /Only 24 left/);
    assert.match(result.errors["lines.1.received"][0], /Only 4 left/);

    const split = run([line(SOAP.id, "3", { damaged: "2", rejected: "2" })]);
    assert.equal(split.ok, false);
    if (!split.ok) assert.match(split.errors["lines.0.damaged"][0], /can't be more than the quantity received/);

    const bad = run([line(SOAP.id, "-1"), line(RICE.id, "abc")]);
    assert.equal(bad.ok, false);

    const decimals = run([line(SOAP.id, "2.5")]);
    assert.equal(decimals.ok, false);
    if (!decimals.ok) assert.match(decimals.errors["lines.0.received"][0], /whole numbers/);
  });

  it("rejects fully received lines, closing nothing, unknown lines and an empty GRN", () => {
    const done = run([line(SOAP.id, "1")], {}, { lines: [{ ...SOAP, receivedQuantity: "20", closedQuantity: "4" }] });
    assert.equal(done.ok, false);
    if (!done.ok) assert.match(done.errors["lines.0.received"][0], /already been received/);

    const closeFull = run([line(SOAP.id, "24", { closeLine: true })]);
    assert.equal(closeFull.ok, false);

    const unknown = run([line("0190a000-0000-7000-8000-0000000000ff", "1")]);
    assert.equal(unknown.ok, false);

    const empty = run([line(SOAP.id, ""), line(RICE.id, "0")]);
    assert.equal(empty.ok, false);
    if (!empty.ok) assert.match(empty.errors.lines[0], /at least one product/);
  });

  it("accepts a future received time (T133); rejects pre-purchase, unrealistic and missing times, and a missing request id", () => {
    assert.equal(run([line(SOAP.id, "1")], {}, { receivedAt: new Date("2026-12-23T10:00:00Z") }).ok, true);
    assert.equal(run([line(SOAP.id, "1")], {}, { receivedAt: new Date("2100-01-01T10:00:00Z") }).ok, false);
    assert.equal(run([line(SOAP.id, "1")], {}, { receivedAt: new Date("2026-12-01T10:00:00Z") }).ok, false);
    assert.equal(run([line(SOAP.id, "1")], {}, { receivedAt: null }).ok, false);
    assert.equal(run([line(SOAP.id, "1")], { requestId: "not-a-uuid" }).ok, false);
  });

  it("outstanding = ordered - received - closed", () => {
    assert.equal(outstandingOf({ quantity: "10", receivedQuantity: "6", closedQuantity: "1.5" }).units, 2500n);
  });
});

describe("purchase receipt status with closed lines", () => {
  it("received + closed covering every line -> RECEIVED", () => {
    assert.equal(deriveReceiptStatus([{ quantity: "24", receivedQuantity: "20", closedQuantity: "4" }]), "RECEIVED");
    assert.equal(deriveReceiptStatus([{ quantity: "24", receivedQuantity: "20", closedQuantity: "3" }]), "PARTIALLY_RECEIVED");
    assert.equal(deriveReceiptStatus([{ quantity: "10", receivedQuantity: "0", closedQuantity: "10" }, { quantity: "5", receivedQuantity: "5" }]), "RECEIVED");
    assert.throws(() => deriveReceiptStatus([{ quantity: "10", receivedQuantity: "8", closedQuantity: "3" }]), /exceeds/);
  });

  it("a voided GRN no longer blocks cancelling, but lines stay locked", () => {
    const facts = { status: "ORDERED" as const, hasReceipts: false, hasGrns: true, hasActiveGrns: false };
    assert.equal(canCancel(facts).allowed, true);
    assert.equal(canEditLines(facts).allowed, false);
    assert.equal(canCancel({ ...facts, hasActiveGrns: true }).allowed, false);
  });

  it("only ordered purchases with something outstanding can receive", () => {
    assert.equal(canReceive({ status: "ORDERED" }).allowed, true);
    assert.equal(canReceive({ status: "PARTIALLY_RECEIVED" }).allowed, true);
    for (const status of ["DRAFT", "RECEIVED", "CANCELLED"] as const) assert.equal(canReceive({ status }).allowed, false);
  });
});

describe("business time zone (Asia/Colombo, UTC+05:30)", () => {
  it("converts wall-clock times both ways", () => {
    assert.equal(zonedLocalToUtc("2026-12-23T14:30", "Asia/Colombo")?.toISOString(), "2026-12-23T09:00:00.000Z");
    assert.equal(utcToZonedLocal(new Date("2026-12-23T09:00:00Z"), "Asia/Colombo"), "2026-12-23T14:30");
    assert.equal(zonedLocalToUtc("2026-02-31T10:00", "Asia/Colombo"), null);
    assert.equal(zonedLocalToUtc("not a date", "Asia/Colombo"), null);
  });

  it("day ranges cover the local calendar day", () => {
    const { start, end } = zonedDayRange("2026-12-23", "Asia/Colombo");
    assert.equal(start.toISOString(), "2026-12-22T18:30:00.000Z");
    assert.equal(end.toISOString(), "2026-12-23T18:30:00.000Z");
  });
});
