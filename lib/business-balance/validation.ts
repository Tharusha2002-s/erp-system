import { add, compare, parseFixed, toPlainString, zero } from "@/lib/fixed-decimal";
import type { BusinessBalanceDirection, BusinessBalanceSource } from "@/lib/generated/prisma/enums";
import { isCalendarDay } from "@/lib/time";
import { ENTRY_DIRECTIONS, ENTRY_SOURCES } from "./rules";

/**
 * Server-side validation of a business balance entry (T129). Nothing the
 * browser calculated is trusted; amounts are exact decimals. The owner chose
 * no upper limit beyond the money column's own size.
 */

const MAX_MONEY = parseFixed("999999999999.99", 2)!;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Errors = Record<string, string[]>;
export type Result<T> = { ok: true; value: T } | { ok: false; errors: Errors };

const text = (value: FormDataEntryValue | null) => (typeof value === "string" ? value.normalize("NFC").trim() : "");

export type ValidBalanceEntry = {
  requestId: string;
  date: string;
  /** "OPENING" sets the opening business balance (always an Add). */
  source: BusinessBalanceSource;
  direction: BusinessBalanceDirection;
  amount: string;
  description: string;
  reference: string | null;
  notes: string | null;
};

/** Reads a balance entry form; `opening` is true on the "Set opening balance" form. */
export function validateBalanceEntry(formData: FormData, context: { today: string; opening: boolean }): Result<ValidBalanceEntry> {
  const errors: Errors = {};
  const fail = (key: string, message: string) => void (errors[key] ??= []).push(message);

  const requestId = text(formData.get("requestId"));
  if (!UUID_RE.test(requestId)) fail("form", "This form has expired. Reload the page and try again.");

  const date = text(formData.get("date"));
  if (!isCalendarDay(date)) fail("date", "Enter the transaction date.");
  else if (date > context.today) fail("date", "The date can't be in the future.");
  else if (date < "2000-01-01") fail("date", "Enter a realistic date.");

  let source: BusinessBalanceSource = "OPENING";
  let direction: BusinessBalanceDirection = "ADD";
  if (!context.opening) {
    const chosenSource = text(formData.get("source"));
    if (!(ENTRY_SOURCES as readonly string[]).includes(chosenSource)) fail("source", "Choose the source: Cash or Sales revenue.");
    else source = chosenSource as BusinessBalanceSource;
    const chosenDirection = text(formData.get("direction"));
    if (!(ENTRY_DIRECTIONS as readonly string[]).includes(chosenDirection)) fail("direction", "Choose Add or Deduct.");
    else direction = chosenDirection as BusinessBalanceDirection;
  }

  // Thousands separators and spaces are accepted ("1,25,000.50").
  const amount = parseFixed(text(formData.get("amount")).replace(/[,\s]/g, ""), 2, 12);
  if (!amount || amount.units === 0n) fail("amount", "Enter an amount greater than 0 (up to 2 decimals).");
  else if (compare(amount, MAX_MONEY) > 0) fail("amount", "This amount is too large.");

  const description = text(formData.get("description"));
  if (description.length < 3) fail("description", "Describe the entry (at least 3 characters).");
  else if (description.length > 500) fail("description", "Use 500 characters or fewer.");

  const reference = text(formData.get("reference"));
  if (reference.length > 100) fail("reference", "Use 100 characters or fewer.");
  const notes = text(formData.get("notes"));
  if (notes.length > 1000) fail("notes", "Use 1,000 characters or fewer.");

  if (Object.keys(errors).length > 0 || !amount) return { ok: false, errors };
  return {
    ok: true,
    value: { requestId, date, source, direction, amount: toPlainString(add(amount, zero(2))), description, reference: reference || null, notes: notes || null },
  };
}

/** A reversal reason (3-500 characters). */
export function reversalReason(input: unknown): string | null {
  const reason = String(input ?? "").normalize("NFC").trim();
  return reason.length >= 3 && reason.length <= 500 ? reason : null;
}
