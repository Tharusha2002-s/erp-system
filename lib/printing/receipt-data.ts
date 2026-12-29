import { customerInvoiceRows, hasPreviousBalance } from "@/lib/deliveries/rules";
import type { CustomerInvoice } from "@/lib/deliveries/queries";
import type { OrderConfirmation } from "@/lib/orders/queries";
import { formatMoney, formatQuantity, formatUnitPrice } from "@/lib/format";
import { PAYMENT_METHOD_LABEL } from "@/lib/finance/rules";

/**
 * What the shop's thermal receipt prints (owner's design, Stage 9): business
 * name and contact, INVOICE, number, date and time, the shop, item / qty /
 * unit price / retail price / total, TOTAL, amount paid, outstanding balance,
 * payment status, previous balance and total outstanding (when the shop owed
 * money from before), the shop's estimated margin (when Settings allow it, as on
 * the A4 invoice), signature block, footer.
 *
 * Built ONLY from the shop-facing CustomerInvoice (getCustomerInvoice selects
 * no buying price, batch cost, COGS, company profit or internal note), so
 * none of those can reach the receipt, its image, its PDF or the printer.
 */
export type ReceiptData = {
  /** T134: an order confirmation prints the same way, titled ORDER CONFIRMATION – PENDING DELIVERY, with no payment lines. */
  kind?: "invoice" | "order";
  business: { name: string; address: string | null; phone: string | null; email: string | null; signatoryName: string | null; signatoryTitle: string | null; footer: string };
  number: string;
  date: string; // dd/mm/yyyy
  time: string; // HH:mm, business time zone
  voided: boolean;
  paymentStatus: string;
  shop: { name: string; owner: string | null; address: string | null; phone: string | null };
  rows: { name: string; qty: string; unit: string; unitPrice: string; retailPrice: string; total: string }[];
  /** "Total Products": the product lines on the invoice (each row once, never the quantities). */
  productCount: number;
  /** T134 order confirmation: the total quantity of the order. */
  quantityTotal?: string;
  total: string;
  paid: string;
  outstanding: string;
  /**
   * When the shop still owed money from before this invoice: that previous
   * balance and the total it owes with this invoice. Null when nothing was
   * owed before (or the invoice is void), so the receipt stays as it was.
   */
  balance: { previous: string; totalDue: string } | null;
  /**
   * T132: the delivery visit's payment summary (newer invoices): what the shop
   * owed before, this delivery, total payable, received today, unpaid on this
   * delivery, and what it owes after. Printed instead of `balance`.
   */
  summary?: { previous: string; total: string; payable: string; received: string; unpaid: string; final: string; method?: string | null } | null;
  /** The shop's own estimated margin at its retail prices; null when Settings hide it. */
  shopMargin: string | null;
  note: string | null;
  paper: 58 | 80;
};

const PAYMENT_LABEL = { UNPAID: "Unpaid", PARTIALLY_PAID: "Partially paid", PAID: "Paid" } as const;

function timeOf(iso: string, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso));
  } catch {
    return "";
  }
}

export function receiptDataOf(invoice: CustomerInvoice): ReceiptData {
  const [y, m, d] = invoice.date.split("-");
  const money = (v: string) => formatMoney(v, invoice.currency);
  const voided = invoice.status === "VOIDED";
  const rows = customerInvoiceRows(invoice.lines);
  return {
    business: {
      name: invoice.business.name,
      address: invoice.business.address,
      phone: invoice.business.phone,
      email: invoice.business.email,
      signatoryName: invoice.business.signatoryName,
      signatoryTitle: invoice.business.signatoryTitle,
      footer: invoice.business.footerNote?.trim() || "Thank you!",
    },
    number: invoice.number,
    date: `${d}/${m}/${y}`,
    time: timeOf(invoice.issuedAt, invoice.timezone),
    voided,
    paymentStatus: voided ? "Void" : PAYMENT_LABEL[invoice.paymentStatus],
    shop: { name: invoice.shop.name, owner: invoice.shop.ownerName, address: invoice.shop.address, phone: invoice.shop.phone },
    rows: rows.map((r) => ({
      name: r.displayName,
      qty: formatQuantity(r.quantity),
      unit: r.unitSymbol,
      unitPrice: formatUnitPrice(r.distributorPrice),
      retailPrice: formatUnitPrice(r.retailPrice),
      total: formatUnitPrice(r.lineTotal),
    })),
    productCount: rows.length,
    total: money(invoice.total),
    paid: money(invoice.paid),
    outstanding: money(invoice.outstanding),
    balance: !invoice.paymentSummary && hasPreviousBalance(invoice) ? { previous: money(invoice.previousBalance!), totalDue: money(invoice.balanceDue!) } : null,
    summary: invoice.paymentSummary
      ? {
          previous: money(invoice.paymentSummary.previous),
          total: money(invoice.paymentSummary.total),
          payable: money(invoice.paymentSummary.payable),
          received: money(invoice.paymentSummary.received),
          unpaid: money(invoice.paymentSummary.unpaid),
          final: money(invoice.paymentSummary.final),
          method: invoice.paymentMethod ? PAYMENT_METHOD_LABEL[invoice.paymentMethod] : null,
        }
      : null,
    shopMargin: invoice.showShopProfit && !voided ? money(invoice.shopProfit) : null,
    note: invoice.note,
    paper: invoice.business.receiptPaperMm,
  };
}

/**
 * T134: the ORDER CONFIRMATION – PENDING DELIVERY for the thermal printer,
 * from the shop-facing OrderConfirmation only (no balance, payment, cost or
 * profit). One row per batch: product (code, batch number), quantity, selling
 * price, shop retail price and line total.
 */
export function orderReceiptDataOf(order: OrderConfirmation): ReceiptData {
  const [y, m, d] = order.date.split("-");
  const money = (v: string) => formatMoney(v, order.currency);
  return {
    kind: "order",
    business: {
      name: order.business.name,
      address: order.business.address,
      phone: order.business.phone,
      email: order.business.email,
      signatoryName: order.business.signatoryName,
      signatoryTitle: order.business.signatoryTitle,
      footer: "Order confirmation. The sales invoice is given on delivery.",
    },
    number: order.number,
    date: `${d}/${m}/${y}`,
    time: timeOf(order.issuedAt, order.timezone),
    voided: order.state === "CANCELLED",
    paymentStatus: "",
    shop: { name: order.shop.name, owner: order.shop.ownerName, address: order.shop.address, phone: order.shop.phone },
    rows: order.lines.map((l) => ({
      name: [l.displayName, [l.sku, l.batch].filter(Boolean).join(" · ")].join(" – "),
      qty: formatQuantity(l.quantity),
      unit: l.unitSymbol,
      unitPrice: formatUnitPrice(l.price),
      retailPrice: formatUnitPrice(l.retailPrice),
      total: formatUnitPrice(l.lineTotal),
    })),
    productCount: order.products,
    quantityTotal: formatQuantity(order.quantity),
    total: money(order.total),
    paid: "",
    outstanding: "",
    balance: null,
    summary: null,
    shopMargin: order.showShopMargin && order.state !== "CANCELLED" ? money(order.shopMargin) : null,
    note: order.note,
    paper: order.business.receiptPaperMm,
  };
}

/** Address, phone and email lines under the business name. */
export function businessContact(data: Pick<ReceiptData, "business">): string[] {
  const { address, phone, email } = data.business;
  return [address, phone && `Tel: ${phone}`, email].filter((t): t is string => Boolean(t?.trim()));
}

/** Why the receipt can't be printed, or null. Guards against an empty or broken invoice reaching the printer. */
export function receiptProblem(data: ReceiptData): string | null {
  if (data.kind === "order") {
    if (!data.number.trim()) return "The order has no number.";
    if (data.rows.length === 0) return "The order has no items to print.";
    if (data.rows.some((r) => !r.name.trim() || !r.qty || !r.total)) return "An item on the order is missing its name, quantity or total.";
    return data.total ? null : "The order total is missing.";
  }
  if (!data.number.trim()) return "The invoice has no number.";
  if (data.rows.length === 0) return "The invoice has no items to print.";
  if (data.rows.some((r) => !r.name.trim() || !r.qty || !r.total)) return "An item on the invoice is missing its name, quantity or total.";
  if (!data.total || !data.paid || !data.outstanding) return "The invoice totals are missing.";
  return null;
}
