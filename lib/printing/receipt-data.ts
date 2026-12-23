import { customerInvoiceRows } from "@/lib/deliveries/rules";
import type { CustomerInvoice } from "@/lib/deliveries/queries";
import { formatMoney, formatQuantity, formatUnitPrice } from "@/lib/format";

/**
 * What the shop's thermal receipt prints (owner's design, Stage 9): business
 * name, INVOICE, number and date, the shop, item / qty / unit price / retail
 * price / total, TOTAL, amount paid, outstanding balance, signature block,
 * footer. Built ONLY from the shop-facing CustomerInvoice: no costs, batches
 * or profit can reach it.
 */
export type ReceiptData = {
  business: { name: string; phone: string | null; signatoryName: string | null; signatoryTitle: string | null; footer: string };
  number: string;
  date: string; // dd/mm/yyyy
  voided: boolean;
  shop: { name: string; owner: string | null; address: string | null; phone: string | null };
  rows: { name: string; qty: string; unit: string; unitPrice: string; retailPrice: string; total: string }[];
  total: string;
  paid: string;
  outstanding: string;
  note: string | null;
  paper: 58 | 80;
};

export function receiptDataOf(invoice: CustomerInvoice): ReceiptData {
  const [y, m, d] = invoice.date.split("-");
  const money = (v: string) => formatMoney(v, invoice.currency);
  return {
    business: {
      name: invoice.business.name,
      phone: invoice.business.phone,
      signatoryName: invoice.business.signatoryName,
      signatoryTitle: invoice.business.signatoryTitle,
      footer: invoice.business.footerNote?.trim() || "Thank you!",
    },
    number: invoice.number,
    date: `${d}/${m}/${y}`,
    voided: invoice.status === "VOIDED",
    shop: { name: invoice.shop.name, owner: invoice.shop.ownerName, address: invoice.shop.address, phone: invoice.shop.phone },
    rows: customerInvoiceRows(invoice.lines).map((r) => ({
      name: r.displayName,
      qty: formatQuantity(r.quantity),
      unit: r.unitSymbol,
      unitPrice: formatUnitPrice(r.distributorPrice),
      retailPrice: formatUnitPrice(r.retailPrice),
      total: formatUnitPrice(r.lineTotal),
    })),
    total: money(invoice.total),
    paid: money(invoice.paid),
    outstanding: money(invoice.outstanding),
    note: invoice.note,
    paper: invoice.business.receiptPaperMm,
  };
}
