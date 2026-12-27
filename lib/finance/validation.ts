import { compare, parseFixed, toPlainString as fmt, add, zero } from "@/lib/fixed-decimal";
import type { BalanceDirection, PaymentMethod, ShopAdjustmentType } from "@/lib/generated/prisma/enums";
import { ADJUSTMENT_TYPES } from "./rules";
import { isCalendarDay } from "@/lib/time";

/**
 * Server-side validation for the finance forms. Amounts and allocations are
 * parsed and re-checked here against what the server loaded (and locked);
 * nothing the browser calculated is trusted.
 */

const MAX_MONEY = parseFixed("999999999999.99", 2)!;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const METHODS: PaymentMethod[] = ["CASH", "BANK_TRANSFER", "CARD", "CHEQUE", "OTHER"];

type Errors = Record<string, string[]>;
type Result<T> = { ok: true; value: T } | { ok: false; errors: Errors };

const text = (value: FormDataEntryValue | null) => (typeof value === "string" ? value.normalize("NFC").trim() : "");

function collector() {
  const errors: Errors = {};
  const fail = (key: string, message: string) => {
    (errors[key] ??= []).push(message);
  };
  return { errors, fail, ok: () => Object.keys(errors).length === 0 };
}

function day(formData: FormData, key: string, today: string, fail: (k: string, m: string) => void, label: string): string {
  const value = text(formData.get(key));
  if (!isCalendarDay(value)) fail(key, `Enter the ${label}.`);
  else if (value > today) fail(key, `The ${label} can't be in the future.`);
  else if (value < "2000-01-01") fail(key, "Enter a realistic date.");
  return value;
}

function money(raw: string, key: string, fail: (k: string, m: string) => void, label = "an amount") {
  const value = parseFixed(raw, 2, 12);
  if (!value || value.units === 0n) {
    fail(key, `Enter ${label} greater than 0 (up to 2 decimals).`);
    return null;
  }
  if (compare(value, MAX_MONEY) > 0) {
    fail(key, "This amount is too large.");
    return null;
  }
  return value;
}

function method(formData: FormData, fail: (k: string, m: string) => void): PaymentMethod {
  const value = text(formData.get("method")) as PaymentMethod;
  if (!METHODS.includes(value)) fail("method", "Choose the payment method.");
  return value;
}

function requestIdOf(formData: FormData, fail: (k: string, m: string) => void): string {
  const id = text(formData.get("requestId"));
  if (!UUID_RE.test(id)) fail("form", "This form has expired. Reload the page and try again.");
  return id;
}

function optional(formData: FormData, key: string, max: number, fail: (k: string, m: string) => void): string | null {
  const value = text(formData.get(key));
  if (value.length > max) fail(key, `Use ${max.toLocaleString("en")} characters or fewer.`);
  return value || null;
}

// -------------------------------------------------------------- payments ---

/** An item that can receive part of a payment (invoice, balance increase or purchase). */
export type PayableItem = { key: string; number: string; day: string; outstanding: string };
export type AllocationInput = { key: string; amount: string };
export type ValidAllocation = { key: string; amount: string };

export function parseAllocations(raw: string): AllocationInput[] | null {
  try {
    const parsed: unknown = JSON.parse(raw || "[]");
    if (!Array.isArray(parsed)) return null;
    return parsed.map((item) => {
      const a = (item ?? {}) as Record<string, unknown>;
      return { key: typeof a.key === "string" ? a.key.trim() : "", amount: typeof a.amount === "string" ? a.amount.trim() : "" };
    });
  } catch {
    return null;
  }
}

export type ValidPayment = {
  requestId: string;
  partyId: string;
  date: string;
  amount: string;
  method: PaymentMethod;
  reference: string | null;
  notes: string | null;
  allocations: ValidAllocation[];
};

/**
 * A payment from a shop or to a supplier, split across chosen items. Each
 * part must be > 0 and at most the item's outstanding; the parts must add up
 * to the payment amount (no unallocated advances, FR-PAY-08).
 */
export function validatePayment(
  formData: FormData,
  context: { today: string; partyField: "shopId" | "supplierId"; party: { isActive: boolean } | null; items: Map<string, PayableItem>; itemNoun: string },
): Result<ValidPayment> {
  const { errors, fail, ok } = collector();
  const requestId = requestIdOf(formData, fail);
  const partyId = text(formData.get(context.partyField));
  if (!UUID_RE.test(partyId) || !context.party) fail(context.partyField, context.partyField === "shopId" ? "Choose the shop." : "Choose the supplier.");
  const date = day(formData, "date", context.today, fail, "payment date");
  const amount = money(text(formData.get("amount")), "amount", fail, "the payment amount");
  const payMethod = method(formData, fail);
  const reference = optional(formData, "reference", 100, fail);
  const notes = optional(formData, "notes", 500, fail);

  const allocations = parseAllocations(text(formData.get("allocations")));
  const valid: ValidAllocation[] = [];
  let applied = zero(2);
  if (!allocations) fail("allocations", "The selected items couldn't be read. Reload the page and try again.");
  else if (allocations.filter((a) => a.amount !== "" && a.amount !== "0").length === 0) fail("allocations", `Choose at least one ${context.itemNoun} to pay.`);
  else {
    const seen = new Set<string>();
    allocations.forEach((a, index) => {
      if (a.amount === "" || a.amount === "0") return;
      const item = context.items.get(a.key);
      if (!item) {
        fail(`allocations.${index}`, `This ${context.itemNoun} isn't open for payment any more.`);
        return;
      }
      if (seen.has(a.key)) {
        fail(`allocations.${index}`, `${item.number} is listed twice.`);
        return;
      }
      seen.add(a.key);
      const part = parseFixed(a.amount, 2, 12);
      const open = parseFixed(item.outstanding, 2)!;
      if (!part || part.units === 0n) fail(`allocations.${index}`, "Enter an amount greater than 0 (up to 2 decimals).");
      else if (compare(part, open) > 0) fail(`allocations.${index}`, `${item.number} has only Rs. ${item.outstanding} outstanding.`);
      else {
        if (date && item.day > date) fail("date", `${item.number} is dated ${item.day}; the payment can't be earlier.`);
        applied = add(applied, part);
        valid.push({ key: a.key, amount: fmt(part) });
      }
    });
    if (amount && ok() && compare(applied, amount) !== 0) {
      fail("allocations", `The amounts applied (Rs. ${fmt(applied)}) must add up to the payment amount (Rs. ${fmt(amount)}).`);
    }
  }
  if (!ok() || !amount) return { ok: false, errors };
  return { ok: true, value: { requestId, partyId, date, amount: fmt(amount), method: payMethod, reference, notes, allocations: valid } };
}

// ------------------------------------------------------ opening balances ---

export type ValidOpeningBalance = { amount: string | null; note: string | null; requestId: string };

/**
 * Opening outstanding balance (T124) typed on the create shop / supplier
 * form, or on the shop's / supplier's page. Optional on the create forms
 * (blank or 0 = none); required (> 0) when added later. Thousands
 * separators are accepted ("25,000"); negatives never are.
 */
export function validateOpeningBalance(formData: FormData, options: { required: boolean }): Result<ValidOpeningBalance> {
  const { errors, fail, ok } = collector();
  const raw = text(formData.get("openingBalance")).replace(/[,\s]/g, "");
  let amount: string | null = null;
  if (raw === "" && !options.required) amount = null;
  else if (raw.startsWith("-")) fail("openingBalance", "The opening balance can't be negative.");
  else {
    const value = parseFixed(raw, 2, 12);
    if (!value) fail("openingBalance", options.required ? "Enter the opening balance, greater than 0 (up to 2 decimals)." : "Enter 0 or more (up to 2 decimals).");
    else if (compare(value, MAX_MONEY) > 0) fail("openingBalance", "This amount is too large.");
    else if (value.units === 0n) {
      if (options.required) fail("openingBalance", "Enter the opening balance, greater than 0 (up to 2 decimals).");
    } else amount = fmt(value);
  }
  const note = optional(formData, "openingNote", 500, fail);
  // The request id makes a retried or double-clicked save create the balance once.
  const requestId = amount ? requestIdOf(formData, fail) : "";
  if (!ok()) return { ok: false, errors };
  return { ok: true, value: { amount, note, requestId } };
}

// ----------------------------------------------------------- adjustments ---

export type ValidShopAdjustment = {
  requestId: string;
  shopId: string;
  direction: BalanceDirection;
  type: Exclude<ShopAdjustmentType, "REVERSAL">;
  amount: string;
  date: string;
  reason: string;
  notes: string | null;
  balanceBefore: string;
  balanceAfter: string;
};

export function validateShopAdjustment(formData: FormData, context: { today: string; shop: { isActive: boolean } | null; balance: string }): Result<ValidShopAdjustment> {
  const { errors, fail, ok } = collector();
  const requestId = requestIdOf(formData, fail);
  const shopId = text(formData.get("shopId"));
  if (!UUID_RE.test(shopId) || !context.shop) fail("shopId", "Choose the shop.");
  const direction = text(formData.get("direction")) as BalanceDirection;
  if (direction !== "INCREASE" && direction !== "REDUCTION") fail("direction", "Choose whether the balance goes up or down.");
  const type = text(formData.get("type")) as Exclude<ShopAdjustmentType, "REVERSAL">;
  if (direction === "INCREASE" || direction === "REDUCTION") {
    if (!ADJUSTMENT_TYPES[direction].includes(type)) {
      fail("type", direction === "INCREASE" ? "An increase can only be a correction or another approved adjustment." : "Choose the type of reduction.");
    }
  }
  const amount = money(text(formData.get("amount")), "amount", fail);
  const date = day(formData, "date", context.today, fail, "adjustment date");
  const reason = text(formData.get("reason"));
  if (reason.length < 3) fail("reason", "Give the reason for this adjustment (at least 3 characters).");
  else if (reason.length > 500) fail("reason", "Use 500 characters or fewer.");
  const notes = optional(formData, "notes", 1000, fail);

  const before = parseFixed(context.balance, 2)!;
  let after = before;
  if (amount && direction === "REDUCTION") {
    if (compare(amount, before) > 0) fail("amount", `The shop owes Rs. ${context.balance}. A reduction can't take the balance below zero.`);
    else after = { units: before.units - amount.units, scale: 2 };
  } else if (amount && direction === "INCREASE") {
    after = add(before, amount);
    if (compare(after, MAX_MONEY) > 0) fail("amount", "This amount is too large.");
  }
  if (!ok() || !amount) return { ok: false, errors };
  return {
    ok: true,
    value: { requestId, shopId, direction, type, amount: fmt(amount), date, reason, notes, balanceBefore: fmt(before), balanceAfter: fmt(after) },
  };
}

// -------------------------------------------------------------- expenses ---

/** Offered by "Add suggested categories" (never inserted automatically). */
export const SUGGESTED_EXPENSE_CATEGORIES = ["Transport", "Fuel", "Rent", "Salaries", "Electricity", "Telephone / Internet", "Packaging", "Maintenance", "Other"];

export type ValidExpense = {
  requestId: string;
  categoryId: string;
  date: string;
  amount: string;
  method: PaymentMethod;
  payee: string | null;
  description: string;
  reference: string | null;
  notes: string | null;
};

export function validateExpense(formData: FormData, context: { today: string; activeCategories: Set<string> }): Result<ValidExpense> {
  const { errors, fail, ok } = collector();
  const requestId = requestIdOf(formData, fail);
  const categoryId = text(formData.get("categoryId"));
  if (!context.activeCategories.has(categoryId)) fail("categoryId", "Choose an expense category.");
  const date = day(formData, "date", context.today, fail, "expense date");
  const amount = money(text(formData.get("amount")), "amount", fail);
  const payMethod = method(formData, fail);
  const payee = optional(formData, "payee", 200, fail);
  const description = text(formData.get("description"));
  if (description.length < 3) fail("description", "Describe the expense (at least 3 characters).");
  else if (description.length > 500) fail("description", "Use 500 characters or fewer.");
  const reference = optional(formData, "reference", 100, fail);
  const notes = optional(formData, "notes", 1000, fail);
  if (!ok() || !amount) return { ok: false, errors };
  return { ok: true, value: { requestId, categoryId, date, amount: fmt(amount), method: payMethod, payee, description, reference, notes } };
}

// -------------------------------------------------------------- cashbook ---

export const MANUAL_CASH_TYPES = ["OPENING_BALANCE", "OWNER_CONTRIBUTION", "OWNER_DRAWING"] as const;
export type ManualCashType = (typeof MANUAL_CASH_TYPES)[number];
export const MANUAL_CASH_LABEL: Record<ManualCashType, string> = {
  OPENING_BALANCE: "Opening balance",
  OWNER_CONTRIBUTION: "Owner contribution (money in)",
  OWNER_DRAWING: "Owner drawing (money out)",
};

export type ValidCashEntry = { requestId: string; type: ManualCashType; date: string; amount: string; method: PaymentMethod; description: string };

export function validateCashEntry(formData: FormData, context: { today: string }): Result<ValidCashEntry> {
  const { errors, fail, ok } = collector();
  const requestId = requestIdOf(formData, fail);
  const type = text(formData.get("type")) as ManualCashType;
  if (!MANUAL_CASH_TYPES.includes(type)) fail("type", "Choose the kind of entry.");
  const date = day(formData, "date", context.today, fail, "entry date");
  const amount = money(text(formData.get("amount")), "amount", fail);
  const payMethod = method(formData, fail);
  const description = text(formData.get("description"));
  if (description.length < 3) fail("description", "Describe the entry (at least 3 characters).");
  else if (description.length > 500) fail("description", "Use 500 characters or fewer.");
  if (!ok() || !amount) return { ok: false, errors };
  return { ok: true, value: { requestId, type, date, amount: fmt(amount), method: payMethod, description } };
}

/** A reversal or void reason (3-500 characters). */
export function reasonOf(input: unknown): string | null {
  const reason = String(input ?? "").normalize("NFC").trim();
  return reason.length >= 3 && reason.length <= 500 ? reason : null;
}
