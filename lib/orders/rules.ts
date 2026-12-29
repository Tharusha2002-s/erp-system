import { type Fixed, add, compare, multiply, parseFixed, parseSignedFixed, rescale, subtract, toPlainString, zero } from "@/lib/fixed-decimal";
import type { ShopOrderStatus } from "@/lib/generated/prisma/enums";

/**
 * Two-stage shop orders (T132, owner's decisions 29 Dec 2026). Pure rules
 * shared by the order form, the delivery form and the server.
 *
 *  1. Collect: an order (products, quantities, agreed selling prices). Not a
 *     sale: no stock, revenue, profit, payment or balance moves.
 *  2. Deliver: a normal delivery linked to the order is the sale. It starts
 *     from what is still to deliver, each product on its oldest batches with
 *     stock (a suggestion the owner confirms or changes). Delivering less than
 *     ordered: the owner keeps the rest pending or closes the order.
 *
 *  Money taken at delivery pays today's invoice first, then the shop's oldest
 *  open items, up to everything the shop owes (no advance payments).
 */

export const ORDER_STATUS_LABEL: Record<ShopOrderStatus, string> = {
  PENDING: "Pending delivery",
  PARTIALLY_DELIVERED: "Partially delivered",
  DELIVERED: "Delivered",
  CANCELLED: "Cancelled",
};

/** Before delivery there is nothing to pay on an order. */
export const ORDER_PAYMENT_LABEL = "Not paid – awaiting delivery";

/** What a delivery does with an order line it delivers less of. */
export const AFTER_DELIVERY = ["keep", "close"] as const;
export type AfterDelivery = (typeof AFTER_DELIVERY)[number];

const qty = (value: string): Fixed => parseSignedFixed(value, 3, 11) ?? zero(3);
const money = (value: string): Fixed => parseSignedFixed(value, 2, 13) ?? zero(2);
const q3 = (value: Fixed) => toPlainString(rescale(value, 3));
const m2 = (value: Fixed) => toPlainString(rescale(value, 2));
const max0 = (value: Fixed) => (value.units < 0n ? zero(value.scale) : value);

/** round(quantity x unit price, 2), as the database checks it. */
export function orderLineTotal(quantity: string, unitPrice: string): string {
  return m2(multiply(qty(quantity), money(unitPrice), 2));
}

export function orderTotal(lines: { lineTotal: string }[]): string {
  return m2(lines.reduce((sum, l) => add(sum, money(l.lineTotal)), zero(2)));
}

/** Quantities delivered per product, from deliveries' current lines (several batches add up). */
export function deliveredByProduct(lines: { productId: string; quantity: string }[]): Map<string, string> {
  const totals = new Map<string, Fixed>();
  for (const line of lines) totals.set(line.productId, add(totals.get(line.productId) ?? zero(3), qty(line.quantity)));
  return new Map([...totals].map(([productId, value]) => [productId, q3(value)]));
}

export type OrderProgressLine = { productId: string; ordered: string; delivered: string; remaining: string };

/** Ordered, delivered and still to deliver, per order line; complete when nothing remains. */
export function orderProgress(lines: { productId: string; quantity: string }[], delivered: Map<string, string>): { lines: OrderProgressLine[]; complete: boolean } {
  const result = lines.map((line) => {
    const done = qty(delivered.get(line.productId) ?? "0");
    return { productId: line.productId, ordered: q3(qty(line.quantity)), delivered: q3(done), remaining: q3(max0(subtract(qty(line.quantity), done))) };
  });
  return { lines: result, complete: result.every((l) => qty(l.remaining).units === 0n) };
}

/** The order's status once a delivery is saved: everything delivered, or the owner's choice for the rest. */
export function statusAfterDelivery(complete: boolean, after: AfterDelivery): Extract<ShopOrderStatus, "DELIVERED" | "PARTIALLY_DELIVERED"> {
  return complete || after === "close" ? "DELIVERED" : "PARTIALLY_DELIVERED";
}

/** The order's status after one of its deliveries is voided (what is left of its deliveries decides). */
export function statusAfterVoid(postedDeliveries: number, complete: boolean): Exclude<ShopOrderStatus, "CANCELLED"> {
  if (postedDeliveries === 0) return "PENDING";
  return complete ? "DELIVERED" : "PARTIALLY_DELIVERED";
}

/**
 * The batches suggested for what is still to deliver: the oldest first (the
 * list comes oldest first), each up to what it holds. `short` is what no batch
 * can cover (0 when there is enough stock).
 */
export function suggestBatches(batches: { id: string; available: string }[], remaining: string): { allocations: { batchId: string; quantity: string }[]; short: string } {
  let left = qty(remaining);
  const allocations: { batchId: string; quantity: string }[] = [];
  for (const batch of batches) {
    if (left.units <= 0n) break;
    const available = qty(batch.available);
    if (available.units <= 0n) continue;
    const take = compare(available, left) < 0 ? available : left;
    allocations.push({ batchId: batch.id, quantity: q3(take) });
    left = subtract(left, take);
  }
  return { allocations, short: q3(max0(left)) };
}

/**
 * The payment summary printed with a delivery: what the shop owed before, this
 * delivery, the total payable, what was received with it (it pays this
 * delivery first), what is still unpaid on this delivery, and what the shop
 * owes after. Built from the snapshot saved with the delivery.
 */
export function deliveryPaymentSummary(input: { previous: string; total: string; received: string }) {
  const previous = money(input.previous);
  const total = money(input.total);
  const received = money(input.received);
  const payable = add(previous, total);
  return {
    previous: m2(previous),
    total: m2(total),
    payable: m2(payable),
    received: m2(received),
    unpaid: m2(max0(subtract(total, received))),
    final: m2(max0(subtract(payable, received))),
  };
}

/** The most that can be received with a delivery: everything the shop owes with it (no advance payments). */
export function maxReceivable(previousOutstanding: string, deliveryTotal: string): string {
  return m2(add(max0(money(previousOutstanding)), money(deliveryTotal)));
}

/** How a payment at delivery splits: this invoice first (up to its total), the rest to older items. */
export function splitDeliveryPayment(amount: string, invoiceTotal: string): { onInvoice: string; toOlder: string } {
  const paid = money(amount);
  const total = money(invoiceTotal);
  const onInvoice = compare(paid, total) <= 0 ? paid : total;
  return { onInvoice: m2(onInvoice), toOlder: m2(subtract(paid, onInvoice)) };
}

/** Whether a quantity typed for a product is acceptable for its unit (3 decimals at most; whole numbers when the unit says so). */
export function quantityProblem(value: string, allowsDecimal: boolean): string | null {
  const parsed = parseFixed(value, 3, 11);
  if (!parsed || parsed.units === 0n) return "Enter a quantity greater than 0 (up to 3 decimals).";
  if (!allowsDecimal && parsed.units % 1000n !== 0n) return "This product's unit only allows whole numbers.";
  return null;
}
