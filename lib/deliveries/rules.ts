import { type Fixed, add, compare, multiply, parseFixed, parseSignedFixed, subtract, toPlainString, zero } from "@/lib/fixed-decimal";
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
export function marginPercent(profit: Fixed, total: Fixed): number | null {
  if (total.units === 0n) return null;
  // tenths of a percent = profit / total x 1000 (both 2 dp), rounded half away from zero
  const num = profit.units * 1000n * (total.units < 0n ? -1n : 1n);
  const den = total.units < 0n ? -total.units : total.units;
  const magnitude = ((num < 0n ? -num : num) * 2n + den) / (2n * den);
  return Number(num < 0n ? -magnitude : magnitude) / 10;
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

/** A delivery line as the SHOP may see it: no batch, no cost, no profit. */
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
};

export type CustomerRow = CustomerLine & { shopProfitPerUnit: string };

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
 * because batches are internal; different prices stay separate rows. Totals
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
      continue;
    }
    const perUnit = subtract(parseFixed(line.retailPrice, 2)!, parseFixed(line.distributorPrice, 2)!);
    const row = { ...line, shopProfitPerUnit: toPlainString(perUnit) };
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
