import { compare, parseFixed, toPlainString as fmt } from "@/lib/fixed-decimal";
import { PAYMENT_METHODS, type PaymentMethodValue } from "@/lib/purchases/validation";
import { type AllocationFigures, deliveryTotals, figuresOf } from "./rules";
import { REALISTIC_DAY_TEXT, isCalendarDay, isRealisticDay } from "@/lib/time";
import { formatMoney } from "@/lib/format";
import { deliveryDayProblem, maxReceivable } from "@/lib/orders/rules";

/**
 * Server-side validation of the delivery form (SRS 7.4). The browser's
 * figures are never trusted: quantities, prices and every total are parsed and
 * recalculated here from the batch data the server loaded (and locked).
 * Errors are keyed "shopId", "deliveryDate", "lines.2.quantity"...
 */

export const MAX_LINES = 100;
const MAX_MONEY = parseFixed("999999999999.99", 2)!; // NUMERIC(14,2)
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** saveAsBatchPrices: also make this shop retail price the batch's default for future deliveries. */
export type LineInput = { batchId: string; quantity: string; distributorPrice: string; retailPrice: string; saveAsBatchPrices: boolean };

/** What the server knows about a submitted batch (read inside the transaction). */
export type DeliveryBatchInfo = {
  id: string;
  number: string;
  productId: string;
  status: "PENDING_RECEIPT" | "ACTIVE" | "VOIDED";
  available: string;
  unitCost: string;
  recommendedPrice: string;
  /** First receipt day in the business time zone (YYYY-MM-DD), null if never received. */
  receivedDay: string | null;
  product: { nameEn: string; isActive: boolean; allowsDecimal: boolean };
};

export type ValidDeliveryLine = {
  batchId: string;
  productId: string;
  quantity: string; // 3 dp
  distributorPrice: string; // 2 dp
  retailPrice: string; // 2 dp
  unitCost: string; // 4 dp, from the batch
  recommendedPrice: string; // 2 dp, from the batch
  /** Update the batch's shop retail price (future deliveries) to this line's retail price. */
  saveAsBatchPrices: boolean;
  lineTotal: string;
  lineCost: string;
  shopProfit: string;
};

/**
 * Editing a posted invoice (T121): the batches the invoice already holds (their
 * available quantity already includes what it holds) and whether the shop stays
 * the same. An edit has no payment fields and needs a reason, except an order
 * still waiting for delivery (T134: changing it before delivery is normal).
 * A delivered order's date can't move past the day it was delivered.
 */
export type EditContext = { held: ReadonlySet<string>; shopUnchanged: boolean; pending?: boolean; deliveredOn?: string | null };

/**
 * A collected order (T134) or the changes to an invoice. No payment: money is
 * received when an order is delivered (validateCompletion).
 */
export type ValidDelivery = {
  requestId: string;
  /** Why the invoice was edited (edits only; may be empty for an order not yet delivered). */
  reason: string | null;
  shopId: string;
  deliveryDate: string;
  invoiceNote: string | null;
  internalNotes: string | null;
  lines: ValidDeliveryLine[];
  total: string;
  cogs: string;
  shopProfit: string;
};

type Errors = Record<string, string[]>;

const text = (value: FormDataEntryValue | null) => (typeof value === "string" ? value.normalize("NFC").trim() : "");

/** The submitted allocation lines (JSON from the form), or null if unreadable. */
export function parseDeliveryLines(raw: string): LineInput[] | null {
  try {
    const parsed: unknown = JSON.parse(raw || "[]");
    if (!Array.isArray(parsed)) return null;
    return parsed.map((item) => {
      const line = (item ?? {}) as Record<string, unknown>;
      const str = (key: string) => (typeof line[key] === "string" ? (line[key] as string).trim() : "");
      return {
        batchId: str("batchId"),
        quantity: str("quantity"),
        distributorPrice: str("distributorPrice"),
        retailPrice: str("retailPrice"),
        saveAsBatchPrices: line.saveAsBatchPrices === true,
      };
    });
  } catch {
    return null;
  }
}

/** Batch ids worth loading for validation (valid UUIDs only). */
export function submittedBatchIds(formData: FormData): string[] {
  const lines = parseDeliveryLines(text(formData.get("lines"))) ?? [];
  return [...new Set(lines.map((l) => l.batchId).filter((id) => UUID_RE.test(id)))];
}

export function validateDelivery(
  formData: FormData,
  context: {
    today: string;
    shop: { isActive: boolean } | null;
    batches: Map<string, DeliveryBatchInfo>;
    edit?: EditContext;
  },
): { ok: true; value: ValidDelivery } | { ok: false; errors: Errors } {
  const errors: Errors = {};
  const fail = (key: string, message: string) => {
    (errors[key] ??= []).push(message);
  };

  const edit = context.edit ?? null;
  const requestId = text(formData.get("requestId"));
  if (!edit && !UUID_RE.test(requestId)) fail("form", "This form has expired. Reload the page and try again.");
  const reason = text(formData.get("editReason"));
  if (edit && !edit.pending && reason.length < 3) fail("editReason", "Say why the invoice is being changed (at least 3 characters).");
  else if (edit && reason.length > 500) fail("editReason", "Use 500 characters or fewer.");

  const shopId = text(formData.get("shopId"));
  if (!shopId) fail("shopId", "Choose the shop.");
  else if (!UUID_RE.test(shopId) || !context.shop) fail("shopId", "Choose a valid shop.");
  else if (!context.shop.isActive && !edit?.shopUnchanged) fail("shopId", "This shop is inactive. Reactivate it before selling to it.");

  const deliveryDate = text(formData.get("deliveryDate"));
  const validDate = isCalendarDay(deliveryDate);
  if (!validDate) fail("deliveryDate", edit && !edit.pending && edit.deliveredOn === undefined ? "Enter the delivery date." : "Enter the order date.");
  else if (!isRealisticDay(deliveryDate)) fail("deliveryDate", REALISTIC_DAY_TEXT);
  else if (edit?.deliveredOn && deliveryDate > edit.deliveredOn) fail("deliveryDate", `The order date can't be after the day it was delivered (${edit.deliveredOn}).`);

  const invoiceNote = text(formData.get("invoiceNote"));
  if (invoiceNote.length > 500) fail("invoiceNote", "Use 500 characters or fewer.");
  const internalNotes = text(formData.get("internalNotes"));
  if (internalNotes.length > 1000) fail("internalNotes", "Use 1,000 characters or fewer.");

  const lines = parseDeliveryLines(text(formData.get("lines")));
  const valid: ValidDeliveryLine[] = [];
  const figures: AllocationFigures[] = [];
  if (!lines) {
    fail("lines", "The delivery lines couldn't be read. Reload the page and try again.");
  } else if (lines.length === 0) {
    fail("lines", "Add at least one product and choose the batch to take it from.");
  } else if (lines.length > MAX_LINES) {
    fail("lines", `An order can have at most ${MAX_LINES} batch lines.`);
  } else {
    const seen = new Set<string>();
    lines.forEach((line, index) => {
      const key = (field: string) => `lines.${index}.${field}`;
      const batch = UUID_RE.test(line.batchId) ? context.batches.get(line.batchId) : undefined;
      if (!batch) {
        fail(key("batchId"), "Choose a batch to take it from.");
        return;
      }
      if (seen.has(batch.id)) {
        fail(key("batchId"), `Batch ${batch.number} is already on this order. Change its quantity instead.`);
        return;
      }
      seen.add(batch.id);
      // An edit may keep a batch the invoice already holds even if the product was deactivated since.
      if (!batch.product.isActive && !edit?.held.has(batch.id)) {
        fail(key("batchId"), `${batch.product.nameEn} is inactive and can't be sold.`);
        return;
      }
      if (batch.status !== "ACTIVE") {
        fail(key("batchId"), `Batch ${batch.number} has no received stock.`);
        return;
      }
      if (validDate && batch.receivedDay && deliveryDate < batch.receivedDay) {
        fail("deliveryDate", `Batch ${batch.number} was received on ${batch.receivedDay}; the sale can't be dated earlier.`);
      }

      const quantity = parseFixed(line.quantity, 3, 11);
      const available = parseFixed(batch.available, 3, 11)!;
      if (!quantity || quantity.units === 0n) fail(key("quantity"), "Enter a quantity greater than 0 (up to 3 decimals).");
      else if (!batch.product.allowsDecimal && quantity.units % 1000n !== 0n) fail(key("quantity"), "This product's unit only allows whole numbers.");
      else if (compare(quantity, available) > 0) fail(key("quantity"), `Only ${trimZeros(batch.available)} available in batch ${batch.number}.`);

      const distributor = parseFixed(line.distributorPrice, 2, 12);
      if (!distributor || distributor.units === 0n) fail(key("distributorPrice"), "Enter your selling price per unit (more than 0, up to 2 decimals).");
      const retail = parseFixed(line.retailPrice, 2, 12);
      if (!retail || retail.units === 0n) fail(key("retailPrice"), "Enter the shop's retail price per unit (more than 0, up to 2 decimals).");

      const cost = parseFixed(batch.unitCost, 4, 10)!;
      if (quantity && quantity.units > 0n && distributor && distributor.units > 0n && retail && retail.units > 0n && !errors[key("quantity")]) {
        const f = figuresOf(quantity, distributor, retail, cost);
        if (compare(f.total, MAX_MONEY) > 0 || compare(f.cost, MAX_MONEY) > 0) {
          fail(key("quantity"), "This line total is too large.");
          return;
        }
        figures.push(f);
        valid.push({
          batchId: batch.id,
          productId: batch.productId,
          quantity: fmt(quantity),
          distributorPrice: fmt(distributor),
          retailPrice: fmt(retail),
          unitCost: fmt(cost),
          recommendedPrice: batch.recommendedPrice,
          saveAsBatchPrices: line.saveAsBatchPrices,
          lineTotal: fmt(f.total),
          lineCost: fmt(f.cost),
          shopProfit: fmt(f.shopProfit),
        });
      }
    });
  }

  const totals = deliveryTotals(figures);
  if (compare(totals.total, MAX_MONEY) > 0) fail("lines", "The invoice total is too large.");

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return {
    ok: true,
    value: {
      requestId,
      reason: edit ? reason : null,
      shopId,
      deliveryDate,
      invoiceNote: invoiceNote || null,
      internalNotes: internalNotes || null,
      lines: valid,
      total: fmt(totals.total),
      cogs: fmt(totals.cost),
      shopProfit: fmt(totals.shopProfit),
    },
  };
}

export type ValidCompletion = { deliveredOn: string; amount: string; method: PaymentMethodValue | null; reference: string | null };

/**
 * Completing an order's delivery (T134): the day it was delivered (not before
 * its order date) and the money received now: full, part or nothing (0). It
 * pays this order first, then what the shop owed before, never more than
 * everything the shop owes with it (no advance payments).
 */
export function validateCompletion(
  formData: FormData,
  context: { orderDay: string; previousOutstanding: string; total: string },
): { ok: true; value: ValidCompletion } | { ok: false; errors: Errors } {
  const errors: Errors = {};
  const fail = (key: string, message: string) => {
    (errors[key] ??= []).push(message);
  };
  const deliveredOn = text(formData.get("deliveredOn"));
  if (!isCalendarDay(deliveredOn)) fail("deliveredOn", "Enter the delivery date.");
  else if (!isRealisticDay(deliveredOn)) fail("deliveredOn", REALISTIC_DAY_TEXT);
  else {
    const problem = deliveryDayProblem(context.orderDay, deliveredOn);
    if (problem) fail("deliveredOn", problem);
  }

  const amount = parseFixed(text(formData.get("amountReceived")) || "0", 2, 12);
  if (!amount) fail("amountReceived", "Enter an amount of 0 or more (up to 2 decimals).");
  else {
    const limit = parseFixed(maxReceivable(context.previousOutstanding, context.total), 2, 13)!;
    if (compare(amount, limit) > 0) {
      fail(
        "amountReceived",
        parseFixed(context.previousOutstanding, 2, 13)?.units === 0n
          ? "The amount received can't be more than the order total."
          : `The amount received can't be more than the shop owes with this order (${formatMoney(fmt(limit))}).`,
      );
    }
  }
  const methodRaw = text(formData.get("paymentMethod"));
  const method = (PAYMENT_METHODS as readonly string[]).includes(methodRaw) ? (methodRaw as PaymentMethodValue) : null;
  if (amount && amount.units > 0n && !method) fail("paymentMethod", "Choose how the shop paid.");
  const reference = text(formData.get("paymentReference"));
  if (reference.length > 100) fail("paymentReference", "Use 100 characters or fewer.");

  if (Object.keys(errors).length > 0 || !amount) return { ok: false, errors };
  const paid = amount.units > 0n;
  return { ok: true, value: { deliveredOn, amount: fmt(amount), method: paid ? method : null, reference: paid ? reference || null : null } };
}

function trimZeros(value: string): string {
  return value.includes(".") ? value.replace(/\.?0+$/, "") : value;
}
