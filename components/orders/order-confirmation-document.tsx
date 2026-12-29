import { DocumentPageStyle, DocumentTitle, LetterheadBlock, MetaGrid } from "@/components/reports/report-document";
import { formatCalendarDate, formatMoney, formatQuantity, formatUnitPrice } from "@/lib/format";
import type { OrderConfirmation } from "@/lib/orders/queries";

/** The words the owner asked for, printed on every order confirmation. */
export const ORDER_CONFIRMATION_TITLE = "ORDER CONFIRMATION – NOT A SALES INVOICE";

/**
 * The shop's order confirmation (T132, first visit), A4. Built ONLY from
 * getOrderConfirmation, which has no balance, payment, cost or profit fields:
 * it shows what was ordered and its expected value, nothing owed.
 */
export function OrderConfirmationDocument({ order }: { order: OrderConfirmation }) {
  const money = (value: string) => formatMoney(value, order.currency);
  return (
    <article
      className="invoice-document paper mx-auto w-full max-w-[210mm] rounded-xl border bg-white p-5 text-[13px] leading-relaxed text-neutral-900 sm:p-8 print:max-w-none print:rounded-none print:border-0 print:p-0 print:[-webkit-print-color-adjust:exact] print:[print-color-adjust:exact]"
      data-testid="order-confirmation"
    >
      <DocumentPageStyle footer={`Order ${order.number} | ${order.business.name} | not a sales invoice`} />
      <LetterheadBlock
        letterhead={{ name: order.business.name, addressLine: order.business.address, phone: order.business.phone, email: order.business.email, registrationNo: order.business.registrationNo, logoUrl: order.business.logoUrl }}
        nameTestId="order-business"
      />
      <DocumentTitle title={ORDER_CONFIRMATION_TITLE} />
      {order.cancelled && (
        <p className="mx-auto -mt-2 mb-3 w-fit rounded border-2 border-red-700 px-2 py-0.5 text-sm font-bold tracking-widest text-red-700" data-testid="order-cancelled">
          CANCELLED
        </p>
      )}
      <MetaGrid
        items={[
          { label: "Order ID", value: order.number, testId: "order-number" },
          { label: "Order date", value: formatCalendarDate(order.date) },
          { label: "Expected total", value: money(order.total) },
        ]}
      />

      <section className="grid gap-4 border-b border-neutral-300 py-4">
        <div>
          <p className="text-xs font-semibold tracking-wide text-neutral-500 uppercase">Order for</p>
          <p className="text-base font-semibold" data-testid="order-shop">
            {order.shop.name}
          </p>
          {order.shop.ownerName && <p>{order.shop.ownerName}</p>}
          {order.shop.address && <p className="whitespace-pre-line text-neutral-600">{order.shop.address}</p>}
          {order.shop.phone && <p className="text-neutral-600">{order.shop.phone}</p>}
        </div>
      </section>

      <div className="overflow-x-auto py-4 print:overflow-visible">
        <table className="w-full min-w-[30rem] border-collapse text-[13px] print:min-w-0" data-testid="order-lines">
          <thead>
            <tr className="bg-[#1f3864] text-left text-xs text-white">
              <th className="py-2 pr-2 pl-2 font-semibold">#</th>
              <th className="py-2 pr-2 font-semibold">Product</th>
              <th className="py-2 pr-2 text-right font-semibold">Ordered qty</th>
              <th className="py-2 pr-2 text-right font-semibold">Unit price</th>
              <th className="py-2 pr-2 text-right font-semibold">Subtotal</th>
            </tr>
          </thead>
          <tbody>
            {order.lines.map((line, i) => (
              <tr key={i} className="border-b border-[#d8dee9] align-top break-inside-avoid even:bg-[#f3f6fb]" data-testid="order-line">
                <td className="py-2 pr-2 pl-2 text-neutral-500 tabular-nums">{i + 1}</td>
                <td className="py-2 pr-2">
                  <span className="font-medium" lang="si">
                    {line.displayName}
                  </span>
                  {line.displayName !== line.nameEn && <span className="block text-xs text-neutral-500">{line.nameEn}</span>}
                </td>
                <td className="py-2 pr-2 text-right whitespace-nowrap tabular-nums">
                  {formatQuantity(line.quantity)} {line.unitSymbol}
                </td>
                <td className="py-2 pr-2 text-right tabular-nums">{formatUnitPrice(line.unitPrice)}</td>
                <td className="py-2 pr-2 text-right font-medium tabular-nums">{money(line.lineTotal)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t-2 border-[#1f3864] bg-[#dfe7f3] font-semibold">
              <td colSpan={4} className="py-2 pr-2 pl-2">
                Total expected order value · {order.lines.length} product{order.lines.length === 1 ? "" : "s"}
              </td>
              <td className="py-2 pr-2 text-right tabular-nums" data-testid="order-total">
                {money(order.total)}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>

      <p className="rounded border border-neutral-400 px-3 py-2 text-xs text-neutral-700" data-testid="order-disclaimer">
        This is an order confirmation, not a sales invoice. Nothing is owed for it. The goods, the final amounts and any payment are recorded on the sales invoice when
        the order is delivered.
      </p>

      <div className="mt-10 grid grid-cols-2 gap-8 text-center text-xs break-inside-avoid">
        <div>
          <div className="mx-auto w-4/5 border-t border-neutral-500" />
          <p className="mt-1.5 font-semibold">{order.business.signatoryName ?? "For the distributor"}</p>
          {order.business.signatoryTitle && <p className="uppercase">{order.business.signatoryTitle}</p>}
        </div>
        <div>
          <div className="mx-auto w-4/5 border-t border-neutral-500" />
          <p className="mt-1.5 font-semibold">Shop (order placed by)</p>
        </div>
      </div>
    </article>
  );
}
