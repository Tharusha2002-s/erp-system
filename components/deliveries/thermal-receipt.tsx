import { cn } from "cn";
import { businessContact, type ReceiptData } from "@/lib/printing/receipt-data";

/**
 * The shop receipt for a 58 mm or 80 mm thermal printer, following the
 * owner's design. Black on white only, no shading (thermal paper). 80 mm
 * prints the five columns side by side; 58 mm puts each item's figures on a
 * second line so nothing is cut off.
 *
 * The box is the paper width; the side padding leaves exactly the printable
 * width of the print head (58 mm paper: 48 mm, 5 mm each side; 80 mm paper:
 * 72 mm, 4 mm each side), so nothing falls outside what the printer can burn.
 */
export function ThermalReceipt({ data, paper }: { data: ReceiptData; paper: 58 | 80 }) {
  const wide = paper === 80;
  const isOrder = data.kind === "order"; // T132: an order confirmation, never a sales invoice
  const rule = "border-t-[2px] border-black";
  const dashed = "border-t-[1.5px] border-dashed border-black";
  return (
    <div
      className={cn("thermal-receipt paper mx-auto bg-white py-[4mm] text-black", wide ? "w-[80mm] px-[4mm] text-[14.5px]" : "w-[58mm] px-[5mm] text-[13px]")}
      style={{ fontFamily: "var(--font-geist-sans), var(--font-noto-sinhala), sans-serif", lineHeight: 1.35 }}
      data-testid="thermal-receipt"
      data-paper={paper}
    >
      <p className={cn("text-center font-extrabold tracking-tight break-words uppercase", wide ? "text-[24px] leading-[1.15]" : "text-[20px] leading-[1.15]")} data-testid="receipt-business">
        {data.business.name}
      </p>
      {businessContact(data).map((t) => (
        <p key={t} className={cn("text-center break-words", wide ? "text-[13px]" : "text-[12px]")} data-testid="receipt-business-contact">
          {t}
        </p>
      ))}
      <div className={cn(rule, "mt-[2.5mm]")} />
      {isOrder ? (
        <div className="my-[2mm] text-center" data-testid="receipt-title">
          <p className={cn("font-extrabold", wide ? "text-[18px]" : "text-[15px]")}>ORDER CONFIRMATION</p>
          <p className="font-bold">PENDING DELIVERY</p>
        </div>
      ) : (
        <p className={cn("my-[2mm] text-center font-bold", wide ? "text-[19px] tracking-[0.45em]" : "text-[16px] tracking-[0.35em]")}>INVOICE</p>
      )}
      {data.voided && <p className="mb-[1.5mm] border-2 border-black text-center font-bold tracking-widest">{isOrder ? "CANCELLED" : "VOID"}</p>}
      <dl className="grid grid-cols-[auto_1fr] gap-x-2 font-semibold">
        <dt>{isOrder ? "Order No:" : "Invoice No:"}</dt>
        <dd className="text-right font-normal" data-testid="receipt-number">
          {data.number}
        </dd>
        <dt>{isOrder ? "Order Date:" : "Date Invoice:"}</dt>
        <dd className="text-right font-normal" data-testid="receipt-date">
          {data.date}
        </dd>
        {data.time && (
          <>
            <dt>Time:</dt>
            <dd className="text-right font-normal" data-testid="receipt-time">
              {data.time}
            </dd>
          </>
        )}
      </dl>
      <div className={cn(dashed, "my-[2mm]")} />
      <p>{isOrder ? "Order for:" : "Invoice to:"}</p>
      <p className={cn("font-bold break-words", wide ? "text-[18px]" : "text-[15.5px]")} data-testid="receipt-shop">
        {data.shop.name}
      </p>
      {data.shop.owner && <p className="break-words">{data.shop.owner}</p>}
      {data.shop.address && <p className="break-words">{data.shop.address}</p>}
      {data.shop.phone && <p>{data.shop.phone}</p>}
      <div className={cn(rule, "mt-[2.5mm]")} />

      {wide ? (
        <table className="w-full table-fixed border-collapse text-[12.5px]" data-testid="receipt-items">
          <colgroup>
            <col />
            <col className="w-[14%]" />
            <col className="w-[17%]" />
            <col className="w-[17%]" />
            <col className="w-[21%]" />
          </colgroup>
          <thead>
            <tr className="border-b-[2px] border-black text-left font-bold">
              <th className="py-[1.2mm] pr-1">Item</th>
              <th className="py-[1.2mm] pr-1">Qty / Unit</th>
              <th className="py-[1.2mm] pr-1 text-right">Unit Price</th>
              <th className="py-[1.2mm] pr-1 text-right">Retail Price</th>
              <th className="py-[1.2mm] text-right">Total</th>
            </tr>
          </thead>
          <tbody>
            {data.rows.map((r, i) => (
              <tr key={i} className="border-b border-dotted border-black align-top" data-testid="receipt-item">
                <td className="py-[1.2mm] pr-1 break-words" data-testid="receipt-item-name">
                  {r.name}
                </td>
                <td className="py-[1.2mm] pr-1">
                  {r.qty} {r.unit}
                </td>
                <td className="py-[1.2mm] pr-1 text-right tabular-nums [overflow-wrap:anywhere]">{r.unitPrice}</td>
                <td className="py-[1.2mm] pr-1 text-right tabular-nums [overflow-wrap:anywhere]">{r.retailPrice}</td>
                <td className="py-[1.2mm] text-right tabular-nums [overflow-wrap:anywhere]" data-testid="receipt-item-total">
                  {r.total}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div data-testid="receipt-items">
          <div className="flex justify-between border-b-[2px] border-black py-[1mm] font-bold">
            <span>Item / Qty × Price (Retail)</span>
            <span>Total</span>
          </div>
          {data.rows.map((r, i) => (
            <div key={i} className="border-b border-dotted border-black py-[1mm]" data-testid="receipt-item">
              <p className="font-semibold break-words" data-testid="receipt-item-name">
                {r.name}
              </p>
              <p className="flex justify-between gap-2 tabular-nums">
                <span>
                  {r.qty} {r.unit} × {r.unitPrice} ({r.retailPrice})
                </span>
                <span className="shrink-0" data-testid="receipt-item-total">
                  {r.total}
                </span>
              </p>
            </div>
          ))}
        </div>
      )}

      <p className="flex justify-between gap-2 pt-[1.5mm] font-semibold">
        <span>Total Products</span>
        <span className="shrink-0 tabular-nums" data-testid="receipt-product-count">
          {data.productCount}
        </span>
      </p>
      {data.quantityTotal && (
        <p className="flex justify-between gap-2 font-semibold">
          <span>Total Quantity</span>
          <span className="shrink-0 tabular-nums" data-testid="receipt-quantity">
            {data.quantityTotal}
          </span>
        </p>
      )}
      <div className={cn(rule, "mt-[2mm]")} />
      <p className={cn("flex items-baseline justify-between gap-2 py-[1.5mm] font-extrabold", wide ? "text-[21px]" : "text-[18px]")}>
        <span>{isOrder ? "ORDER TOTAL" : "TOTAL"}</span>
        <span className="shrink-0 tabular-nums" data-testid="receipt-total">
          {data.total}
        </span>
      </p>
      <div className={rule} />
      {!isOrder && (
      <>
      <p className="flex justify-between gap-2 pt-[1.5mm] font-semibold">
        <span>Amount Paid</span>
        <span className="shrink-0 font-normal tabular-nums" data-testid="receipt-paid">
          {data.paid}
        </span>
      </p>
      <p className="flex justify-between gap-2 py-[1.5mm] font-semibold">
        <span>Outstanding Balance</span>
        <span className="shrink-0 font-bold tabular-nums" data-testid="receipt-outstanding">
          {data.outstanding}
        </span>
      </p>
      <p className="flex justify-between gap-2 pb-[1.5mm] font-semibold">
        <span>Payment Status</span>
        <span className="shrink-0 font-bold" data-testid="receipt-payment-status">
          {data.paymentStatus}
        </span>
      </p>
      <div className={rule} />
      </>
      )}
      {data.summary && (
        <div className="py-[1.5mm]" data-testid="receipt-summary">
          <p className="font-extrabold">PAYMENT SUMMARY</p>
          {(
            [
              ["Previous Outstanding", data.summary.previous, "receipt-summary-previous", false],
              ["This Delivery", data.summary.total, "receipt-summary-total", false],
              ["Total Payable", data.summary.payable, "receipt-summary-payable", true],
              ["Received Today", data.summary.received, "receipt-summary-received", false],
              ...(data.summary.method ? ([["Payment Method", data.summary.method, "receipt-summary-method", false]] as const) : []),
              ["This Delivery Unpaid", data.summary.unpaid, "receipt-summary-unpaid", false],
            ] as const
          ).map(([label, value, testId, strong]) => (
            <p key={testId} className="flex justify-between gap-2 font-semibold">
              <span>{label}</span>
              <span className={cn("shrink-0 tabular-nums", strong ? "font-bold" : "font-normal")} data-testid={testId}>
                {value}
              </span>
            </p>
          ))}
          <p className={cn("flex items-baseline justify-between gap-2 pt-[1mm] font-extrabold", wide ? "text-[18px]" : "text-[16px]")}>
            <span>Final Outstanding</span>
            <span className="shrink-0 tabular-nums" data-testid="receipt-summary-final">
              {data.summary.final}
            </span>
          </p>
          <div className={cn(rule, "mt-[1.5mm]")} />
        </div>
      )}
      {data.balance && (
        <div data-testid="receipt-balance">
          <p className="flex justify-between gap-2 pt-[1.5mm] font-semibold">
            <span>Previous Balance</span>
            <span className="shrink-0 font-normal tabular-nums" data-testid="receipt-previous-balance">
              {data.balance.previous}
            </span>
          </p>
          <p className={cn("flex items-baseline justify-between gap-2 py-[1.5mm] font-extrabold", wide ? "text-[18px]" : "text-[16px]")}>
            <span>Total Outstanding</span>
            <span className="shrink-0 tabular-nums" data-testid="receipt-total-due">
              {data.balance.totalDue}
            </span>
          </p>
          <div className={rule} />
        </div>
      )}
      {data.shopMargin && (
        <div className="border-b border-dotted border-black py-[1.5mm]" data-testid="receipt-shop-margin">
          <p className="flex justify-between gap-2 font-semibold">
            <span>Est. Shop Margin</span>
            <span className="shrink-0 font-bold tabular-nums">{data.shopMargin}</span>
          </p>
          <p className={wide ? "text-[12px]" : "text-[11px]"}>If every item is sold at the retail prices above. An estimate.</p>
        </div>
      )}
      <div className={cn(dashed, "mt-[1mm]")} />
      {data.note && <p className="mt-[2mm] break-words">{data.note}</p>}

      <div className="mt-[12mm] flex flex-col items-center text-center">
        <div className="w-[70%] border-t-[1.5px] border-black" />
        {data.business.signatoryName && <p className="mt-[1.5mm] font-semibold">{data.business.signatoryName}</p>}
        {data.business.signatoryTitle && <p className="font-bold uppercase">{data.business.signatoryTitle}</p>}
      </div>
      <div className={cn(dashed, "mt-[3mm]")} />
      <p className="mt-[2mm] text-center font-bold whitespace-pre-line" data-testid="receipt-footer">
        {data.business.footer}
      </p>
    </div>
  );
}
