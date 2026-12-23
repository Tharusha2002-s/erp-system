import { customerInvoiceRows } from "@/lib/deliveries/rules";
import type { CustomerInvoice } from "@/lib/deliveries/queries";
import { formatCalendarDate, formatMoney, formatQuantity } from "@/lib/format";

const PAYMENT_LABEL = { UNPAID: "Unpaid", PARTIALLY_PAID: "Partially paid", PAID: "Paid" } as const;

/**
 * The SHOP-FACING invoice / receipt (SRS 4.9, 7.5, Appendix D). It receives
 * only a CustomerInvoice, which has no buying price, cost, profit, batch or
 * supplier fields at all (FR-INV-04, SRS 5.3). Product names are the Sinhala
 * snapshot when there was one, else English (FR-INV-06/07), rendered with the
 * embedded Noto Sans Sinhala font (FR-INV-09/10).
 */
export function InvoiceDocument({ invoice }: { invoice: CustomerInvoice }) {
  const money = (value: string) => formatMoney(value, invoice.currency);
  const rows = customerInvoiceRows(invoice.lines);
  const showMargin = invoice.showShopProfit;
  const adjusted = Number(invoice.adjusted) > 0;

  return (
    <article
      className="invoice-document mx-auto w-full max-w-[210mm] rounded-xl border bg-white p-5 text-[13px] leading-relaxed text-neutral-900 sm:p-8 print:max-w-none print:rounded-none print:border-0 print:p-0"
      data-testid="invoice-document"
    >
      <style>{"@page { size: A4; margin: 12mm; }"}</style>
      <header className="flex flex-col gap-4 border-b border-neutral-300 pb-4 sm:flex-row sm:items-start sm:justify-between print:flex-row">
        <div className="flex flex-col gap-0.5">
          <p className="text-lg font-semibold" data-testid="invoice-business">
            {invoice.business.name}
          </p>
          {invoice.business.address && <p className="whitespace-pre-line text-neutral-600">{invoice.business.address}</p>}
          <p className="text-neutral-600">{[invoice.business.phone, invoice.business.email].filter(Boolean).join(" · ")}</p>
          {invoice.business.registrationNo && <p className="text-neutral-600">Reg. no. {invoice.business.registrationNo}</p>}
        </div>
        <div className="flex flex-col gap-0.5 text-left sm:text-right print:text-right">
          <p className="text-xs font-semibold tracking-[0.2em] text-neutral-500 uppercase">Invoice</p>
          <p className="text-xl font-semibold tracking-tight" data-testid="invoice-number">
            {invoice.number}
          </p>
          <p className="text-neutral-600">Date: {formatCalendarDate(invoice.date)}</p>
          {invoice.status === "VOIDED" && (
            <p className="mt-1 inline-block self-start rounded border-2 border-neutral-900 px-2 py-0.5 text-sm font-bold tracking-widest sm:self-end print:self-end" data-testid="invoice-void">
              VOID
            </p>
          )}
        </div>
      </header>

      <section className="grid gap-4 border-b border-neutral-300 py-4 sm:grid-cols-2 print:grid-cols-2">
        <div>
          <p className="text-xs font-semibold tracking-wide text-neutral-500 uppercase">Bill to</p>
          <p className="text-base font-semibold" data-testid="invoice-shop">
            {invoice.shop.name}
          </p>
          {invoice.shop.ownerName && <p>{invoice.shop.ownerName}</p>}
          {invoice.shop.address && <p className="whitespace-pre-line text-neutral-600">{invoice.shop.address}</p>}
          {invoice.shop.phone && <p className="text-neutral-600">{invoice.shop.phone}</p>}
        </div>
        <dl className="grid grid-cols-[auto_1fr] content-start gap-x-4 gap-y-1 sm:justify-self-end print:justify-self-end">
          <dt className="text-neutral-600">Invoice total</dt>
          <dd className="text-right font-semibold tabular-nums">{money(invoice.total)}</dd>
          <dt className="text-neutral-600">Payment</dt>
          <dd className="text-right" data-testid="invoice-payment-status">
            {invoice.status === "VOIDED" ? "Void" : PAYMENT_LABEL[invoice.paymentStatus]}
          </dd>
        </dl>
      </section>

      <div className="overflow-x-auto py-4 print:overflow-visible">
        <table className="w-full min-w-[34rem] border-collapse text-[13px] print:min-w-0" data-testid="invoice-lines">
          <thead>
            <tr className="border-b-2 border-neutral-900 text-left text-xs text-neutral-600">
              <th className="py-2 pr-2 font-medium">#</th>
              <th className="py-2 pr-2 font-medium">Product</th>
              <th className="py-2 pr-2 text-right font-medium">Qty</th>
              <th className="py-2 pr-2 text-right font-medium">Unit price</th>
              <th className="py-2 pr-2 text-right font-medium">Retail price</th>
              {showMargin && <th className="py-2 pr-2 text-right font-medium">Est. margin / unit</th>}
              <th className="py-2 text-right font-medium">Amount</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => (
              <tr key={`${row.productId}-${row.distributorPrice}-${row.retailPrice}`} className="border-b border-neutral-200 align-top" data-testid="invoice-line">
                <td className="py-2 pr-2 text-neutral-500 tabular-nums">{i + 1}</td>
                <td className="py-2 pr-2">
                  <span className="font-medium break-words" lang={row.displayName === row.nameEn ? "en" : "si"} data-testid="invoice-line-name">
                    {row.displayName}
                  </span>
                  <span className="block text-xs text-neutral-500">{row.unit}</span>
                </td>
                <td className="py-2 pr-2 text-right tabular-nums" data-testid="invoice-line-qty">
                  {formatQuantity(row.quantity)}
                </td>
                <td className="py-2 pr-2 text-right tabular-nums" data-testid="invoice-line-price">
                  {money(row.distributorPrice)}
                </td>
                <td className="py-2 pr-2 text-right tabular-nums">{money(row.retailPrice)}</td>
                {showMargin && <td className="py-2 pr-2 text-right tabular-nums">{money(row.shopProfitPerUnit)}</td>}
                <td className="py-2 text-right font-medium tabular-nums" data-testid="invoice-line-total">
                  {money(row.lineTotal)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <section className="flex flex-col gap-4 sm:flex-row sm:justify-between print:flex-row print:justify-between">
        <div className="flex max-w-sm flex-col gap-2 text-neutral-700">
          {showMargin && (
            <p className="rounded-lg border border-neutral-300 px-3 py-2" data-testid="invoice-shop-profit">
              <span className="block text-xs font-semibold tracking-wide text-neutral-500 uppercase">Estimated shop margin</span>
              <span className="text-base font-semibold tabular-nums">{money(invoice.shopProfit)}</span>
              <span className="block text-xs text-neutral-500">Potential profit if every item is sold at the retail prices above. An estimate, not guaranteed.</span>
            </p>
          )}
          {invoice.note && (
            <p data-testid="invoice-note">
              <span className="block text-xs font-semibold tracking-wide text-neutral-500 uppercase">Note</span>
              <span className="whitespace-pre-line">{invoice.note}</span>
            </p>
          )}
        </div>
        <dl className="grid w-full max-w-xs grid-cols-[1fr_auto] gap-x-6 gap-y-1 self-start sm:ml-auto" data-testid="invoice-totals">
          <dt className="text-neutral-600">Subtotal</dt>
          <dd className="text-right tabular-nums">{money(invoice.total)}</dd>
          <dt className="border-t border-neutral-900 pt-1 font-semibold">Invoice total</dt>
          <dd className="border-t border-neutral-900 pt-1 text-right text-base font-semibold tabular-nums" data-testid="invoice-total">
            {money(invoice.total)}
          </dd>
          <dt className="text-neutral-600">Amount paid</dt>
          <dd className="text-right tabular-nums" data-testid="invoice-paid">
            {money(invoice.paid)}
          </dd>
          {adjusted && (
            <>
              <dt className="text-neutral-600">Adjustments</dt>
              <dd className="text-right tabular-nums">{money(invoice.adjusted)}</dd>
            </>
          )}
          <dt className="font-semibold">Outstanding</dt>
          <dd className="text-right font-semibold tabular-nums" data-testid="invoice-outstanding">
            {money(invoice.outstanding)}
          </dd>
        </dl>
      </section>

      <footer className="mt-10 flex flex-col gap-8 break-inside-avoid">
        <div className="grid grid-cols-2 gap-10">
          <div className="border-t border-neutral-400 pt-1.5 text-xs text-neutral-600">Authorized signature ({invoice.business.name})</div>
          <div className="border-t border-neutral-400 pt-1.5 text-xs text-neutral-600">Received by (shop)</div>
        </div>
        {invoice.business.footerNote && <p className="text-center text-xs text-neutral-500">{invoice.business.footerNote}</p>}
      </footer>
    </article>
  );
}
