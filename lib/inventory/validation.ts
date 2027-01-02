import { compare, lineTotal, parseFixed, toPlainString } from "@/lib/fixed-decimal";
import type { BatchStatus, StockAdjustmentReason } from "@/lib/generated/prisma/enums";
import { ADJUSTMENT_REASONS, type AdjustmentDirection } from "./rules";
import { REALISTIC_DAY_TEXT, isCalendarDay, isRealisticDay } from "@/lib/time";

/**
 * Server-side validation of a manual stock adjustment (FR-STK-05) against the
 * batch as it is INSIDE the adjustment transaction (after the row lock), so
 * two concurrent decreases can't both take the same stock.
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const ADJUSTMENT_NOTE_MAX = 500;
export const REORDER_LEVEL_MAX_DIGITS = 11;

export type AdjustableBatch = {
  status: BatchStatus;
  remaining: string;
  /** T135: held by orders waiting for delivery; a decrease can't take it. */
  reserved?: string;
  unitCost: string;
  allowsDecimal: boolean;
  /** Business day the batch first received stock (YYYY-MM-DD), null if never. */
  firstReceivedDay: string | null;
};

export type ValidAdjustment = {
  requestId: string;
  direction: AdjustmentDirection;
  /** Positive quantity, 3 dp. */
  quantity: string;
  /** Signed quantity for the ledger (negative for a decrease). */
  change: string;
  reason: StockAdjustmentReason;
  note: string;
  day: string;
  /** Remaining quantity after the adjustment. */
  remainingAfter: string;
  /** Quantity x batch unit cost (2 dp): the stock value added or removed. */
  value: string;
};

type Errors = Record<string, string[]>;
const text = (value: unknown) => (typeof value === "string" ? value.normalize("NFC").trim() : "");

/**
 * A positive quantity with at most 3 decimals (whole numbers for units like
 * pieces). Returns the parsed value or an error message.
 */
export function parseQuantity(input: string, allowsDecimal: boolean, { allowZero = false } = {}): { ok: true; value: string } | { ok: false; error: string } {
  const value = parseFixed(input, 3, REORDER_LEVEL_MAX_DIGITS);
  if (!input || !value) return { ok: false, error: allowZero ? "Enter a number of 0 or more (up to 3 decimals)." : "Enter a quantity greater than 0 (up to 3 decimals)." };
  if (!allowZero && value.units <= 0n) return { ok: false, error: "Enter a quantity greater than 0." };
  if (!allowsDecimal && value.units % 1000n !== 0n) return { ok: false, error: "This product's unit only allows whole numbers." };
  return { ok: true, value: toPlainString(value) };
}

export function validateAdjustment(
  formData: FormData,
  ctx: { batch: AdjustableBatch; today: string },
): { ok: true; value: ValidAdjustment } | { ok: false; errors: Errors } {
  const errors: Errors = {};
  const fail = (key: string, message: string) => (errors[key] ??= []).push(message);

  const requestId = text(formData.get("requestId"));
  if (!UUID_RE.test(requestId)) fail("form", "This form has expired. Reload the page and try again.");

  if (ctx.batch.status !== "ACTIVE") fail("batchId", "Only batches that have received stock through a GRN can be adjusted.");

  const directionRaw = text(formData.get("direction"));
  const direction: AdjustmentDirection | null = directionRaw === "increase" || directionRaw === "decrease" ? directionRaw : null;
  if (!direction) fail("direction", "Choose whether to increase or decrease the stock.");

  const quantityInput = text(formData.get("quantity"));
  const parsed = parseQuantity(quantityInput, ctx.batch.allowsDecimal);
  if (!parsed.ok) fail("quantity", parsed.error);

  const remaining = parseFixed(ctx.batch.remaining, 3, 12)!;
  const reserved = parseFixed(ctx.batch.reserved ?? "0", 3, 12) ?? { units: 0n, scale: 3 };
  const free = { units: remaining.units - reserved.units, scale: 3 };
  const shown = (v: { units: bigint; scale: number }) => toPlainString(v).replace(/\.?0+$/, "") || "0";
  if (parsed.ok && direction === "decrease" && compare(parseFixed(parsed.value, 3, 12)!, free) > 0) {
    fail(
      "quantity",
      reserved.units > 0n
        ? `Only ${shown(free)} can be taken from this batch: ${shown(reserved)} of its ${shown(remaining)} is reserved for orders waiting for delivery. Change or cancel those orders first.`
        : `Only ${shown(remaining)} available in this batch. Stock can't go below zero.`,
    );
  }

  const reason = text(formData.get("reason")) as StockAdjustmentReason;
  if (!direction || !ADJUSTMENT_REASONS[direction].includes(reason)) {
    fail("reason", direction === "increase" ? "Choose why stock is being added (count correction or other)." : "Choose a reason for the adjustment.");
  }

  const note = text(formData.get("note"));
  if (note.length < 3) fail("note", "Explain the adjustment (at least 3 characters).");
  else if (note.length > ADJUSTMENT_NOTE_MAX) fail("note", `Keep the explanation under ${ADJUSTMENT_NOTE_MAX} characters.`);

  const day = text(formData.get("date"));
  if (!isCalendarDay(day)) {
    fail("date", "Enter the adjustment date.");
  } else if (!isRealisticDay(day)) {
    fail("date", REALISTIC_DAY_TEXT);
  } else if (ctx.batch.firstReceivedDay && day < ctx.batch.firstReceivedDay) {
    fail("date", "The adjustment date can't be before the batch was received.");
  }

  if (Object.keys(errors).length > 0 || !direction || !parsed.ok) return { ok: false, errors };

  const quantity = parseFixed(parsed.value, 3, 12)!;
  const after = direction === "decrease" ? { units: remaining.units - quantity.units, scale: 3 } : { units: remaining.units + quantity.units, scale: 3 };
  return {
    ok: true,
    value: {
      requestId,
      direction,
      quantity: parsed.value,
      change: direction === "decrease" ? `-${parsed.value}` : parsed.value,
      reason,
      note,
      day,
      remainingAfter: toPlainString(after),
      value: toPlainString(lineTotal(quantity, parseFixed(ctx.batch.unitCost, 4, 12)!)),
    },
  };
}
