import { type Fixed, add, compare, parseSignedFixed, rescale, subtract, toPlainString, zero } from "@/lib/fixed-decimal";
import type { FulfilmentStatus, RecordStatus } from "@/lib/generated/prisma/enums";

/**
 * Collect order, then deliver (T134, 29 Dec 2026; T135, 2 Jan 2027: the sale is
 * recorded on delivery). Pure rules shared by the forms, the pages and the server.
 *
 *  1. Collect: the owner picks the shop, the products and the exact batches,
 *     quantities and prices. It is saved as an order waiting for delivery (an
 *     order number, its order date). NOT a sale: its quantities are reserved
 *     in their batches (no stock taken) and nothing counts in revenue, cost,
 *     profit, the shop's balance or payments; its figures are estimates.
 *  2. Before delivery the order can be changed (a new revision of the same
 *     invoice: the reservations follow) or cancelled (the reservation ends).
 *  3. Complete delivery: the sale. The reserved stock is taken, revenue, cost
 *     and profit count on the delivery date, the order joins the shop's
 *     balance, and any money received pays this order first, then the shop's
 *     oldest open items, up to everything the shop owes (no advance payments).
 */

export type OrderState = "PENDING_DELIVERY" | "DELIVERED" | "CANCELLED";

export const ORDER_STATE_LABEL: Record<OrderState, string> = {
  PENDING_DELIVERY: "Pending delivery",
  DELIVERED: "Delivered",
  CANCELLED: "Cancelled",
};

/** An order is cancelled when its invoice is voided, whatever its delivery stage. */
export function orderStateOf(status: RecordStatus, fulfilment: FulfilmentStatus): OrderState {
  if (status === "VOIDED") return "CANCELLED";
  return fulfilment === "PENDING_DELIVERY" ? "PENDING_DELIVERY" : "DELIVERED";
}

/** Before delivery there is nothing to pay on an order. */
export const ORDER_PAYMENT_LABEL = "Not paid – awaiting delivery";

const money = (value: string): Fixed => parseSignedFixed(value, 2, 13) ?? zero(2);
const m2 = (value: Fixed) => toPlainString(rescale(value, 2));
const max0 = (value: Fixed) => (value.units < 0n ? zero(value.scale) : value);

/**
 * The payment summary of a delivery visit: what the shop owed before, this
 * order, the total payable, what was received with it (it pays this order
 * first), what is still unpaid on this order, and what the shop owes after.
 * Built from the snapshot saved when the order was delivered.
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

/** Why an order can't be delivered on this day (null when it can): never before its order day. */
export function deliveryDayProblem(orderDay: string, deliveredDay: string): string | null {
  return deliveredDay < orderDay ? `The delivery date can't be before the order date (${orderDay}).` : null;
}

/** Why an order can't be completed as it stands (null when it can). */
export function completeBlock(input: { status: RecordStatus; fulfilment: FulfilmentStatus; orderNumber: string | null }): string | null {
  if (input.status !== "POSTED") return "This order was cancelled, so it can't be delivered.";
  if (!input.orderNumber || input.fulfilment === "DELIVERED") return "This order has already been delivered.";
  return null;
}
