import { customerInvoiceRows, hasPreviousBalance } from "@/lib/deliveries/rules";
import type { CustomerInvoice } from "@/lib/deliveries/queries";
import { DocumentPageStyle, DocumentTitle, LetterheadBlock, MetaGrid } from "@/components/reports/report-document";
import { formatCalendarDate, formatMoney, formatQuantity } from "@/lib/format";
import { PAYMENT_METHOD_LABEL } from "@/lib/finance/rules";

const PAYMENT_LABEL = { UNPAID: "Unpaid", PARTIALLY_PAID: "Partially paid", PAID: "Paid" } as const;

/**
 * The SHOP-FACING invoice / receipt (SRS 4.9, 7.5, Appendix D). It receives
 * only a CustomerInvoice, which has no buying price, cost, profit or supplier
 * fields at all (FR-INV-04, SRS 5.3); batch numbers are printed (T134). Product names are the Sinhala
 * snapshot when there was one, else English (FR-INV-06/07), rendered with the
 * embedded Noto Sans Sinhala font (FR-INV-09/10).
 */
export function InvoiceDocument({ invoice }: { invoice: CustomerInvoice }) {
  const money = (value: string) => formatMoney(value, invoice.currency);
  const rows = customerInvoiceRows(invoice.lines);
  const showMargin = invoice.showShopProfit;
  const adjusted = Number(invoice.adjusted) > 0;
  const summary = invoice.paymentSummary; // T132: newer invoices print the delivery visit's payment summary
  const balance = !summary && hasPreviousBalance(invoice);

  return (
    <article
      className="invoice-document paper mx-auto w-full max-w-[210mm] rounded-xl border bg-white p-5 text-[13px] leading-relaxed text-neutral-900 sm:p-8 print:max-w-none print:rounded-none print:border-0 print:p-0 print:[-webkit-print-color-adjust:exact] print:[print-color-adjust:exact]"
      data-testid="invoice-document"
    >
      <DocumentPageStyle footer={`Sales invoice ${invoice.number} | ${invoice.business.name}`} />
      <LetterheadBlock
        letterhead={{ name: invoice.business.name, addressLine: invoice.business.address, phone: invoice.business.phone, email: invoice.business.email, registrationNo: invoice.business.registrationNo, logoUrl: invoice.business.logoUrl }}
        nameTestId="invoice-business"
      />
      <DocumentTitle title="Sales invoice" />
      {invoice.status === "VOIDED" && (
        <p className="mx-auto -mt-2 mb-3 w-fit rounded border-2 border-red-700 px-2 py-0.5 text-sm font-bold tracking-widest text-red-700" data-testid="invoice-void">
          VOID
        </p>
      )}
      <MetaGrid
        items={[
          { label: "Invoice no.", value: invoice.number, testId: "invoice-number" },
          ...(invoice.orderNumber ? [{ label: "Order ID", value: invoice.orderNumber, testId: "invoice-order" }] : []),
          ...(invoice.orderDate ? [{ label: "Order date", value: formatCalendarDate(invoice.orderDate) }] : []),
          { label: invoice.orderNumber ? "Invoice / delivery date" : "Invoice date", value: formatCalendarDate(invoice.date), testId: "invoice-delivered-on" },
          { label: "Payment", value: invoice.status === "VOIDED" ? "Void" : PAYMENT_LABEL[invoice.paymentStatus], testId: "invoice-payment-status" },
          { label: "Invoice total", value: money(invoice.total) },
        ]}
      />

      <section className="grid gap-4 border-b border-neutral-300 py-4">
        <div>
          <p className="text-xs font-semibold tracking-wide text-neutral-500 uppercase">Bill to</p>
          <p className="text-base font-semibold" data-testid="invoice-shop">
            {invoice.shop.name}
          </p>
          {invoice.shop.ownerName && <p>{invoice.shop.ownerName}</p>}
          {invoice.shop.address && <p className="whitespace-pre-line text-neutral-600">{invoice.shop.address}</p>}
          {invoice.shop.phone && <p className="text-neutral-600">{invoice.shop.phone}</p>}
        </div>
      </section>

      <div className="overflow-x-auto py-4 print:overflow-visible">
        <table className="w-full min-w-[34rem] border-collapse text-[13px] print:min-w-0" data-testid="invoice-lines">
          <thead>
            <tr className="bg-[#1f3864] text-left text-xs text-white">
              <th className="py-2 pr-2 pl-2 font-semibold">#</th>
              <th className="py-2 pr-2 font-semibold">Product</th>
              <th className="py-2 pr-2 text-right font-semibold">Qty</th>
              <th className="py-2 pr-2 text-right font-semibold">Unit price</th>
              <th className="py-2 pr-2 text-right font-semibold">Retail price</th>
              {showMargin && <th className="py-2 pr-2 text-right font-semibold">Est. margin / unit</th>}
              <th className="py-2 pr-2 text-right font-semibold">Amount</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => (
              <tr key={`${row.productId}-${row.distributorPrice}-${row.retailPrice}`} className="border-b border-[#d8dee9] align-top break-inside-avoid even:bg-[#f3f6fb]" data-testid="invoice-line">
                <td className="py-2 pr-2 pl-2 text-neutral-500 tabular-nums">{i + 1}</td>
                <td className="py-2 pr-2">
                  <span className="font-medium break-words" lang={row.displayName === row.nameEn ? "en" : "si"} data-testid="invoice-line-name">
                    {row.displayName}
                  </span>
                  <span className="block text-xs text-neutral-500">
                    {row.unit}
                    {row.batches.length > 0 && (
                      <span data-testid="invoice-line-batch">
                        {" "}
                        · Batch {row.batches.join(", ")}
                      </span>
                    )}
                  </span>
                </td>
                <td className="py-2 pr-2 text-right tabular-nums" data-testid="invoice-line-qty">
                  {formatQuantity(row.quantity)}
                </td>
                <td className="py-2 pr-2 text-right tabular-nums" data-testid="invoice-line-price">
                  {money(row.distributorPrice)}
                </td>
                <td className="py-2 pr-2 text-right tabular-nums">{money(row.retailPrice)}</td>
                {showMargin && <td className="py-2 pr-2 text-right tabular-nums">{money(row.shopProfitPerUnit)}</td>}
                <td className="py-2 pr-2 text-right font-medium tabular-nums" data-testid="invoice-line-total">
                  {money(row.lineTotal)}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t-2 border-[#1f3864] font-semibold break-inside-avoid">
              <td className="py-2 pr-2 pl-2" colSpan={showMargin ? 7 : 6}>
                Total products: <span data-testid="invoice-product-count">{rows.length}</span>
              </td>
            </tr>
          </tfoot>
        </table>
      </div>

      <section className="flex flex-col gap-4 sm:flex-row sm:justify-between print:flex-row print:justify-between">
        <div className="flex max-w-sm flex-col gap-2 text-neutral-700">
          {showMargin && (
            <p className="rounded-lg border border-neutral-300 px-3 py-2" data-testid="invoice-shop-profit">
              <span className="block text-xs font-semibold tracking-wide text-neutral-500 uppercase">Estimated shop margin</span>
              <span className="text-base font-semibold tabular-nums">{money(invoice.shopProfit)}</span>
              <span className="block text-xs text-neutral-500">
                Shop retail price − your price, per unit (column “Est. margin / unit”), times the quantity. Potential profit if every item is sold at the retail prices
                above. An estimate, not guaranteed.
              </span>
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
          {summary && (
            <>
              <dt className="col-span-2 mt-2 border-t border-neutral-300 pt-1.5 text-xs font-semibold tracking-wide text-neutral-500 uppercase">Payment summary</dt>
              <dt className="text-neutral-600">Previous outstanding</dt>
              <dd className="text-right tabular-nums" data-testid="invoice-summary-previous">
                {money(summary.previous)}
              </dd>
              <dt className="text-neutral-600">This delivery</dt>
              <dd className="text-right tabular-nums">{money(summary.total)}</dd>
              <dt className="font-medium">Total payable</dt>
              <dd className="text-right font-medium tabular-nums" data-testid="invoice-summary-payable">
                {money(summary.payable)}
              </dd>
              <dt className="text-neutral-600">Received today</dt>
              <dd className="text-right tabular-nums" data-testid="invoice-summary-received">
                {money(summary.received)}
              </dd>
              {invoice.paymentMethod && (
                <>
                  <dt className="text-neutral-600">Payment method</dt>
                  <dd className="text-right" data-testid="invoice-summary-method">
                    {PAYMENT_METHOD_LABEL[invoice.paymentMethod]}
                  </dd>
                </>
              )}
              <dt className="text-neutral-600">This delivery unpaid</dt>
              <dd className="text-right tabular-nums" data-testid="invoice-summary-unpaid">
                {money(summary.unpaid)}
              </dd>
              <dt className="border-t border-neutral-900 pt-1 font-semibold">Final outstanding</dt>
              <dd className="border-t border-neutral-900 pt-1 text-right text-base font-semibold tabular-nums" data-testid="invoice-summary-final">
                {money(summary.final)}
              </dd>
            </>
          )}
          {balance && (
            <>
              <dt className="mt-1 border-t border-neutral-300 pt-1 text-neutral-600">Previous balance</dt>
              <dd className="mt-1 border-t border-neutral-300 pt-1 text-right tabular-nums" data-testid="invoice-previous-balance">
                {money(invoice.previousBalance!)}
              </dd>
              <dt className="border-t border-neutral-900 pt-1 font-semibold">Total outstanding</dt>
              <dd className="border-t border-neutral-900 pt-1 text-right text-base font-semibold tabular-nums" data-testid="invoice-balance-due">
                {money(invoice.balanceDue!)}
              </dd>
            </>
          )}
        </dl>
      </section>

      <footer className="mt-10 flex flex-col gap-8 break-inside-avoid">
        <div className="grid grid-cols-2 gap-10">
          <div className="border-t border-neutral-400 pt-1.5 text-xs text-neutral-600">
            Authorized signature ({invoice.business.name})
            {invoice.business.signatoryName && (
              <span className="block font-medium text-neutral-800" data-testid="invoice-signatory">
                {invoice.business.signatoryName}
                {invoice.business.signatoryTitle && `, ${invoice.business.signatoryTitle}`}
              </span>
            )}
          </div>
          <div className="border-t border-neutral-400 pt-1.5 text-xs text-neutral-600">Received by (shop)</div>
        </div>
        {invoice.business.footerNote && <p className="text-center text-xs whitespace-pre-line text-neutral-500">{invoice.business.footerNote}</p>}
      </footer>
    </article>
  );
}
