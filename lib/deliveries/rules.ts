import { type Fixed, add, compare, multiply, parseFixed, parseSignedFixed, subtract, toPlainString, zero } from "@/lib/fixed-decimal";
import { formatMoney } from "@/lib/format";
import type { RecordStatus } from "@/lib/generated/prisma/enums";

/**
 * Delivery and invoice rules (SRS 4.7, 4.9, 5.1-5.3). Pure functions shared by
 * the delivery form (live figures) and the server (authoritative figures), so
 * both always agree; PostgreSQL CHECKs verify every line again.
 *
 * One delivery line = one BATCH ALLOCATION. Each line is calculated on its own
 * batch's buying price; there is never an average cost.
 *   line total            = round(quantity x distributor price, 2)
 *   line cost (COGS)      = round(quantity x batch buying price, 2)    owner only
 *   gross profit          = line total - line cost                    owner only
 *   shop potential profit = round(quantity x (retail - distributor), 2)
 */

export const DELIVERY_STATUS_LABEL: Record<RecordStatus, string> = { POSTED: "Delivered", VOIDED: "Voided" };

/** Customer-facing product name (Appendix D.2): Sinhala when available, else English. */
export function invoiceDisplayName(nameSi: string | null | undefined, nameEn: string): string {
  const si = nameSi?.normalize("NFC").trim();
  return si ? si : nameEn.normalize("NFC").trim();
}

export type AllocationInput = { quantity: string; distributorPrice: string; retailPrice: string; unitCost: string };

export type AllocationFigures = {
  quantity: Fixed;
  total: Fixed; // 2 dp
  cost: Fixed; // 2 dp, owner only
  profit: Fixed; // 2 dp, may be negative
  shopProfit: Fixed; // 2 dp, may be negative
  shopProfitPerUnit: Fixed; // 2 dp, may be negative
};

/** Parses the inputs of one allocation; null when any is missing or invalid. */
export function allocationFigures(input: AllocationInput): AllocationFigures | null {
  const quantity = parseFixed(input.quantity, 3, 11);
  const distributor = parseFixed(input.distributorPrice, 2, 12);
  const retail = parseFixed(input.retailPrice, 2, 12);
  const unitCost = parseFixed(input.unitCost, 4, 10);
  if (!quantity || !distributor || !retail || !unitCost || quantity.units === 0n) return null;
  return figuresOf(quantity, distributor, retail, unitCost);
}

export function figuresOf(quantity: Fixed, distributor: Fixed, retail: Fixed, unitCost: Fixed): AllocationFigures {
  const total = multiply(quantity, distributor, 2);
  const cost = multiply(quantity, unitCost, 2);
  const perUnit = subtract(retail, distributor);
  return {
    quantity,
    total,
    cost,
    profit: subtract(total, cost),
    shopProfit: multiply(quantity, perUnit, 2),
    shopProfitPerUnit: perUnit,
  };
}

export type DeliveryTotals = { quantity: Fixed; total: Fixed; cost: Fixed; profit: Fixed; shopProfit: Fixed };

export function deliveryTotals(lines: AllocationFigures[]): DeliveryTotals {
  const totals = lines.reduce(
    (t, l) => ({ quantity: add(t.quantity, l.quantity), total: add(t.total, l.total), cost: add(t.cost, l.cost), shopProfit: add(t.shopProfit, l.shopProfit) }),
    { quantity: zero(3), total: zero(2), cost: zero(2), shopProfit: zero(2) },
  );
  return { ...totals, profit: subtract(totals.total, totals.cost) };
}

/** Gross margin as a percentage of the sale (one decimal), or null for a zero sale. */
export function marginPercent(profit: Fixed, total: Fixed, places = 1): number | null {
  if (total.units === 0n) return null;
  // percent in 10^-places = profit / total x 100 x 10^places (both 2 dp), rounded half away from zero
  const scale = 10n ** BigInt(places);
  const num = profit.units * 100n * scale * (total.units < 0n ? -1n : 1n);
  const den = total.units < 0n ? -total.units : total.units;
  const magnitude = ((num < 0n ? -num : num) * 2n + den) / (2n * den);
  return Number(num < 0n ? -magnitude : magnitude) / Number(scale);
}

export type PriceWarning = "BELOW_COST" | "RETAIL_BELOW_DISTRIBUTOR";

export const PRICE_WARNING_TEXT: Record<PriceWarning, string> = {
  BELOW_COST: "Below this batch's buying price: sold at a loss",
  RETAIL_BELOW_DISTRIBUTOR: "Shop retail price is below your selling price",
};

/**
 * The SRS sets no selling-price limit, so prices are never blocked; these are
 * warnings shown on the form and in the review step (decision T51).
 */
export function priceWarnings(input: { distributorPrice: string; retailPrice: string; unitCost: string }): PriceWarning[] {
  const distributor = parseFixed(input.distributorPrice, 2, 12);
  const retail = parseFixed(input.retailPrice, 2, 12);
  const cost = parseFixed(input.unitCost, 4, 10);
  const warnings: PriceWarning[] = [];
  if (distributor && cost && compare(distributor, cost) < 0) warnings.push("BELOW_COST");
  if (distributor && retail && compare(retail, distributor) < 0) warnings.push("RETAIL_BELOW_DISTRIBUTOR");
  return warnings;
}

// ------------------------------------------------------- default prices ---

export type PriceSource = "batch" | "last-delivery";
export type PriceDefault = { price: string; from: PriceSource } | null;

/**
 * The prices a delivery line starts with when the owner ticks a batch (both
 * stay editable):
 *  - our selling price: the selling price on the product's last delivery
 *    (there is no selling price on purchases or batches: owner's decision);
 *  - shop retail price: the batch's retail price (entered on the purchase or
 *    saved later); for batches that predate it (null), the retail price on
 *    the product's last delivery.
 * Nothing found -> null (the owner types it). Never invented.
 */
export function priceDefaults(
  batch: { retailPrice: string | null },
  lastDelivery: { distributorPrice: string; retailPrice: string } | null,
): { selling: PriceDefault; retail: PriceDefault } {
  const positive = (value: string | null | undefined) => {
    const fixed = value ? parseFixed(value, 2, 12) : null;
    return fixed && fixed.units > 0n ? toPlainString(fixed) : null;
  };
  const pick = (own: string | null, fallback: string | null | undefined): PriceDefault => {
    const mine = positive(own);
    if (mine) return { price: mine, from: "batch" };
    const last = positive(fallback);
    return last ? { price: last, from: "last-delivery" } : null;
  };
  return { selling: pick(null, lastDelivery?.distributorPrice), retail: pick(batch.retailPrice, lastDelivery?.retailPrice) };
}

// ------------------------------------------------- customer-facing invoice ---

/** A delivery line as the SHOP may see it: no cost, no profit (the batch number only, T134). */
export type CustomerLine = {
  productId: string;
  displayName: string;
  nameEn: string;
  unit: string;
  /** Short unit for narrow receipts ("pcs", "kg"). */
  unitSymbol: string;
  quantity: string;
  distributorPrice: string;
  retailPrice: string;
  lineTotal: string;
  shopProfit: string;
  /** The batch number it came from (T134: printed on the A4 invoice). */
  batch?: string;
};

export type CustomerRow = CustomerLine & { shopProfitPerUnit: string; batches: string[] };

/**
 * Does the shop invoice / receipt show "Previous balance" and "Total
 * outstanding"? Only when the shop still owed money from before this invoice,
 * and never on a void invoice; otherwise the document stays as it was.
 */
export function hasPreviousBalance(invoice: { status: RecordStatus; previousBalance: string | null; balanceDue: string | null }): boolean {
  if (invoice.status === "VOIDED" || invoice.previousBalance === null || invoice.balanceDue === null) return false;
  const previous = parseFixed(invoice.previousBalance, 2);
  return previous !== null && compare(previous, zero(2)) > 0;
}

/**
 * Rows printed on the shop invoice. Allocations of the same product at the
 * same selling and retail prices (e.g. two batches) are one row for the shop,
 * listing its batch numbers; different prices stay separate rows. Totals
 * add the stored line totals, so the invoice total always equals the sum.
 */
export function customerInvoiceRows(lines: CustomerLine[]): CustomerRow[] {
  const rows: CustomerRow[] = [];
  const byKey = new Map<string, CustomerRow>();
  for (const line of lines) {
    const key = `${line.productId}|${line.distributorPrice}|${line.retailPrice}`;
    const existing = byKey.get(key);
    if (existing) {
      existing.quantity = plus(existing.quantity, line.quantity, 3);
      existing.lineTotal = plus(existing.lineTotal, line.lineTotal, 2);
      existing.shopProfit = plus(existing.shopProfit, line.shopProfit, 2);
      if (line.batch && !existing.batches.includes(line.batch)) existing.batches.push(line.batch);
      continue;
    }
    const perUnit = subtract(parseFixed(line.retailPrice, 2)!, parseFixed(line.distributorPrice, 2)!);
    const row = { ...line, shopProfitPerUnit: toPlainString(perUnit), batches: line.batch ? [line.batch] : [] };
    byKey.set(key, row);
    rows.push(row);
  }
  return rows;
}

function plus(a: string, b: string, scale: number): string {
  return toPlainString(add(parseSignedFixed(a, scale)!, parseSignedFixed(b, scale)!));
}

// ------------------------------------------------------------------- void ---

/**
 * Why a delivery can't be voided, or null. Payments taken at delivery are
 * voided with it; anything recorded later (payments that also cover other
 * invoices, invoice adjustments) must be undone in Payments first.
 */
export function deliveryVoidBlock(input: { status: RecordStatus; sharedPayments: string[]; adjustments: number }): string | null {
  if (input.status === "VOIDED") return "This delivery has already been voided.";
  if (input.sharedPayments.length > 0) {
    return `Payment ${input.sharedPayments.join(", ")} also covers other invoices, so it can't be voided here. Void that payment in Payments first.`;
  }
  if (input.adjustments > 0) return "A balance reduction (discount, write-off or correction) is applied to this invoice. Reverse it in Payments first.";
  return null;
}

// ================================================================ editing ===
// Editing a posted invoice (T121): the invoice keeps its id and number and
// gets a new revision. The current lines' stock goes back to their own
// batches, the new lines take theirs; payments stay where they are.

/** What this invoice already holds of each batch (its current lines), so an edit can reuse it. */
export function heldByBatch(lines: { batchId: string; quantity: string }[]): Map<string, string> {
  const held = new Map<string, Fixed>();
  for (const line of lines) {
    const quantity = parseFixed(line.quantity, 3, 11);
    if (!quantity) continue;
    held.set(line.batchId, add(held.get(line.batchId) ?? zero(3), quantity));
  }
  return new Map([...held].map(([batchId, quantity]) => [batchId, toPlainString(quantity)]));
}

/** A batch's quantity available to an edit: what it has left plus what this invoice holds of it. */
export function availableForEdit(remaining: string, held: string | undefined): string {
  const left = parseSignedFixed(remaining, 3) ?? zero(3);
  return toPlainString(held ? add(left, parseFixed(held, 3, 11) ?? zero(3)) : left);
}

export type InvoiceContent = {
  shopId: string;
  deliveryDate: string;
  invoiceNote: string | null;
  internalNotes: string | null;
  lines: { batchId: string; quantity: string; distributorPrice: string; retailPrice: string }[];
};

/** Would saving change nothing (same shop, date, notes and the same batches, quantities and prices)? */
export function sameInvoiceContent(a: InvoiceContent, b: InvoiceContent): boolean {
  const num = (value: string, scale: number) => {
    const n = parseFixed(value, scale, 12);
    return n ? toPlainString(n) : value;
  };
  const lines = (c: InvoiceContent) =>
    c.lines
      .map((l) => `${l.batchId}|${num(l.quantity, 3)}|${num(l.distributorPrice, 2)}|${num(l.retailPrice, 2)}`)
      .sort()
      .join(";");
  return (
    a.shopId === b.shopId &&
    a.deliveryDate === b.deliveryDate &&
    (a.invoiceNote ?? "") === (b.invoiceNote ?? "") &&
    (a.internalNotes ?? "") === (b.internalNotes ?? "") &&
    lines(a) === lines(b)
  );
}

/**
 * Why these changes can't be saved, or null:
 *  - a voided invoice is never edited;
 *  - its payments and balance reductions belong to its shop, so with any of
 *    them in force the shop can't change (payments are never moved silently);
 *  - the new total can't be below the balance reductions applied to it
 *    (reverse the reduction first). Below what was PAID is allowed (T129):
 *    the paid amount follows the new total, see paymentExcess.
 */
export function deliveryEditBlock(input: {
  status: RecordStatus;
  shopChanged: boolean;
  postedPayments: number;
  reductions: number;
  newTotal: string;
  paid: string;
  adjusted: string;
}): string | null {
  if (input.status === "VOIDED") return "This invoice has been voided, so it can't be edited.";
  if (input.shopChanged && (input.postedPayments > 0 || input.reductions > 0)) {
    return "Payments or balance reductions are recorded on this invoice for its shop, so the shop can't be changed. Keep the shop, or void them in Payments first.";
  }
  const adjusted = parseFixed(input.adjusted, 2, 12) ?? zero(2);
  const total = parseFixed(input.newTotal, 2, 12) ?? zero(2);
  if (compare(total, adjusted) < 0) {
    return `The new total (${formatMoney(toPlainString(total))}) is less than the balance reductions applied to this invoice (${formatMoney(toPlainString(adjusted))}). Reverse the reduction in Payments first, then edit.`;
  }
  return null;
}

/**
 * Editing a paid invoice below what was paid (T129, owner's decision): the paid
 * amount follows the new total. Returns how much paid money comes off the
 * invoice: paid + reduced − new total, when that is more than 0 (never more
 * than what was paid), else "0.00".
 */
export function paymentExcess(input: { newTotal: string; paid: string; adjusted: string }): string {
  const paid = parseFixed(input.paid, 2, 12) ?? zero(2);
  const settled = add(paid, parseFixed(input.adjusted, 2, 12) ?? zero(2));
  const total = parseFixed(input.newTotal, 2, 12) ?? zero(2);
  if (compare(settled, total) <= 0) return "0.00";
  const excess = subtract(settled, total);
  return toPlainString(add(compare(excess, paid) > 0 ? paid : excess, zero(2)));
}

/**
 * Which receipts give up the excess: the latest first (by payment date, then
 * the order recorded), each by at most what it put on this invoice. Every
 * receipt touched is replaced by a smaller one (receipts are never edited).
 */
export function paymentReductionPlan(payments: { id: string; onInvoice: string }[], excess: string): { id: string; take: string }[] {
  let left = parseFixed(excess, 2, 12) ?? zero(2);
  const plan: { id: string; take: string }[] = [];
  for (const payment of payments) {
    if (left.units <= 0n) break;
    const onInvoice = parseFixed(payment.onInvoice, 2, 12) ?? zero(2);
    if (onInvoice.units <= 0n) continue;
    const take = compare(onInvoice, left) < 0 ? onInvoice : left;
    plan.push({ id: payment.id, take: toPlainString(add(take, zero(2))) });
    left = subtract(left, take);
  }
  return plan;
}

