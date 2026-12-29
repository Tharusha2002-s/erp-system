import { DocumentPageStyle, DocumentTitle, LetterheadBlock, MetaGrid } from "@/components/reports/report-document";
import { formatCalendarDate, formatMoney, formatQuantity, formatUnitPrice } from "@/lib/format";
import type { OrderConfirmation, OrderCosting } from "@/lib/orders/queries";

/** The words the owner asked for, printed on every order confirmation (T134). */
export const ORDER_CONFIRMATION_TITLE = "ORDER CONFIRMATION – PENDING DELIVERY";

/**
 * The order confirmation printed when an order is collected (T134), A4. The
 * shop's copy is built ONLY from getOrderConfirmation (no balance, payment,
 * buying price, cost or profit). The owner's internal copy adds `costing`
 * (getOrderCosting): batch buying price, batch cost, gross profit and its
 * percentage. The internal copy is labelled so it is never handed over.
 */
export function OrderConfirmationDocument({ order, costing }: { order: OrderConfirmation; costing?: OrderCosting | null }) {
  const money = (value: string) => formatMoney(value, order.currency);
  const internal = Boolean(costing);
  const margin = order.showShopMargin;
  return (
    <article
      className="invoice-document paper mx-auto w-full max-w-[210mm] rounded-xl border bg-white p-5 text-[13px] leading-relaxed text-neutral-900 sm:p-8 print:max-w-none print:rounded-none print:border-0 print:p-0 print:[-webkit-print-color-adjust:exact] print:[print-color-adjust:exact]"
      data-testid="order-confirmation"
    >
      <DocumentPageStyle footer={`Order ${order.number} | ${order.business.name}${internal ? " | INTERNAL – not for the shop" : ""}`} />
      <LetterheadBlock
        letterhead={{ name: order.business.name, addressLine: order.business.address, phone: order.business.phone, email: order.business.email, registrationNo: order.business.registrationNo, logoUrl: order.business.logoUrl }}
        nameTestId="order-business"
      />
      <DocumentTitle title={ORDER_CONFIRMATION_TITLE} />
      {internal && (
        <p className="mx-auto -mt-2 mb-3 w-fit rounded border-2 border-neutral-800 px-2 py-0.5 text-sm font-bold tracking-widest" data-testid="order-internal">
          INTERNAL COPY – NOT FOR THE SHOP
        </p>
      )}
      {order.state === "CANCELLED" && (
        <p className="mx-auto -mt-2 mb-3 w-fit rounded border-2 border-red-700 px-2 py-0.5 text-sm font-bold tracking-widest text-red-700" data-testid="order-cancelled">
          CANCELLED
        </p>
      )}
      {order.state === "DELIVERED" && (
        <p className="mx-auto -mt-2 mb-3 w-fit rounded border border-neutral-500 px-2 py-0.5 text-xs font-semibold tracking-wide" data-testid="order-delivered">
          DELIVERED – see sales invoice {order.invoiceNumber}
        </p>
      )}
      <MetaGrid
        items={[
          { label: "Order ID", value: order.number, testId: "order-number" },
          { label: "Order date", value: formatCalendarDate(order.date) },
          { label: "Order value", value: money(order.total) },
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
        <table className="w-full min-w-[36rem] border-collapse text-[12.5px] print:min-w-0" data-testid="order-lines">
          <thead>
            <tr className="bg-[#1f3864] text-left text-xs text-white">
              <th className="py-2 pr-2 pl-2 font-semibold">#</th>
              <th className="py-2 pr-2 font-semibold">Product</th>
              <th className="py-2 pr-2 font-semibold">Batch</th>
              <th className="py-2 pr-2 text-right font-semibold">Qty</th>
              <th className="py-2 pr-2 text-right font-semibold">Price / unit</th>
              <th className="py-2 pr-2 text-right font-semibold">Retail / unit</th>
              <th className="py-2 pr-2 text-right font-semibold">Line total</th>
              {margin && <th className="py-2 pr-2 text-right font-semibold">Shop margin</th>}
              {internal && (
                <>
                  <th className="py-2 pr-2 text-right font-semibold">Buying / unit</th>
                  <th className="py-2 pr-2 text-right font-semibold">Batch cost</th>
                  <th className="py-2 pr-2 text-right font-semibold">Gross profit</th>
                </>
              )}
            </tr>
          </thead>
          <tbody>
            {order.lines.map((line, i) => {
              const cost = costing?.lines.get(line.id);
              return (
                <tr key={line.id} className="border-b border-[#d8dee9] align-top break-inside-avoid even:bg-[#f3f6fb]" data-testid="order-line">
                  <td className="py-2 pr-2 pl-2 text-neutral-500 tabular-nums">{i + 1}</td>
                  <td className="py-2 pr-2">
                    <span className="font-medium" lang="si">
                      {line.displayName}
                    </span>
                    {line.displayName !== line.nameEn && <span className="block text-xs text-neutral-500">{line.nameEn}</span>}
                    {line.sku && <span className="block text-xs text-neutral-500">Code {line.sku}</span>}
                  </td>
                  <td className="py-2 pr-2 font-mono text-xs whitespace-nowrap" data-testid="order-line-batch">
                    {line.batch}
                  </td>
                  <td className="py-2 pr-2 text-right whitespace-nowrap tabular-nums">
                    {formatQuantity(line.quantity)} {line.unitSymbol}
                  </td>
                  <td className="py-2 pr-2 text-right tabular-nums">{formatUnitPrice(line.price)}</td>
                  <td className="py-2 pr-2 text-right tabular-nums">{formatUnitPrice(line.retailPrice)}</td>
                  <td className="py-2 pr-2 text-right font-medium tabular-nums" data-testid="order-line-total">
                    {money(line.lineTotal)}
                  </td>
                  {margin && <td className="py-2 pr-2 text-right tabular-nums">{money(line.shopMargin)}</td>}
                  {internal && (
                    <>
                      <td className="py-2 pr-2 text-right tabular-nums">{cost ? formatUnitPrice(cost.unitCost) : "—"}</td>
                      <td className="py-2 pr-2 text-right tabular-nums" data-testid="order-line-cost">
                        {cost ? money(cost.cost) : "—"}
                      </td>
                      <td className="py-2 pr-2 text-right tabular-nums" data-testid="order-line-profit">
                        {cost ? `${money(cost.profit)}${cost.percent ? ` (${cost.percent}%)` : ""}` : "—"}
                      </td>
                    </>
                  )}
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr className="border-t-2 border-[#1f3864] bg-[#dfe7f3] font-semibold">
              <td colSpan={6} className="py-2 pr-2 pl-2">
                Total order value
              </td>
              <td className="py-2 pr-2 text-right tabular-nums" data-testid="order-total">
                {money(order.total)}
              </td>
              {margin && <td className="py-2 pr-2 text-right tabular-nums">{money(order.shopMargin)}</td>}
              {internal && costing && (
                <>
                  <td />
                  <td className="py-2 pr-2 text-right tabular-nums" data-testid="order-cost">
                    {money(costing.cost)}
                  </td>
                  <td className="py-2 pr-2 text-right tabular-nums" data-testid="order-profit">
                    {money(costing.profit)}
                    {costing.percent ? ` (${costing.percent}%)` : ""}
                  </td>
                </>
              )}
            </tr>
          </tfoot>
        </table>
      </div>

      <dl className="ml-auto grid w-full max-w-xs grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-sm break-inside-avoid" data-testid="order-totals">
        <dt>Total products</dt>
        <dd className="text-right tabular-nums" data-testid="order-products">
          {order.products}
        </dd>
        <dt>Total quantity</dt>
        <dd className="text-right tabular-nums" data-testid="order-quantity">
          {formatQuantity(order.quantity)}
        </dd>
        <dt className="border-t border-neutral-400 pt-1 font-semibold">Total order value</dt>
        <dd className="border-t border-neutral-400 pt-1 text-right font-semibold tabular-nums">{money(order.total)}</dd>
        {margin && (
          <>
            <dt>Est. shop margin</dt>
            <dd className="text-right tabular-nums" data-testid="order-shop-margin">
              {money(order.shopMargin)}
            </dd>
          </>
        )}
      </dl>
      {margin && <p className="mt-1 text-right text-xs text-neutral-500">If every item is sold at the retail prices above. An estimate.</p>}
      {order.note && <p className="mt-3 rounded border border-neutral-300 px-3 py-2 text-xs whitespace-pre-line">{order.note}</p>}

      <p className="mt-4 rounded border border-neutral-400 px-3 py-2 text-xs text-neutral-700" data-testid="order-disclaimer">
        Your order is reserved and will be delivered. The sales invoice with any payment is given on delivery.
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
