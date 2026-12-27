import type { ReactNode } from "react";
import { ADJUSTMENT_TYPE_LABEL, DIRECTION_LABEL, PAYMENT_METHOD_LABEL } from "@/lib/finance/rules";
import type { getShopAdjustment, getShopPayment, getSupplierPayment } from "@/lib/finance/queries";
import { formatCalendarDate, formatMoney } from "@/lib/format";

/**
 * Printable finance documents. Shop-facing documents (payment receipt,
 * balance adjustment note) show only amounts the shop already sees: never
 * buying prices, cost or profit.
 */

function Shell({ testId, businessName, kind, number, date, voided, children }: { testId: string; businessName: string; kind: string; number: string; date: string; voided: boolean; children: ReactNode }) {
  return (
    <article
      className="paper mx-auto w-full max-w-[210mm] rounded-xl border bg-white p-5 text-[13px] leading-relaxed text-neutral-900 sm:p-8 print:max-w-none print:rounded-none print:border-0 print:p-0"
      data-testid={testId}
    >
      <style>{"@page { size: A4; margin: 12mm; }"}</style>
      <header className="flex flex-col gap-3 border-b border-neutral-300 pb-4 sm:flex-row sm:items-start sm:justify-between print:flex-row">
        <p className="text-lg font-semibold">{businessName}</p>
        <div className="sm:text-right print:text-right">
          <p className="text-xs font-semibold tracking-[0.2em] text-neutral-500 uppercase">{kind}</p>
          <p className="text-xl font-semibold tracking-tight" data-testid="doc-number">
            {number}
          </p>
          <p className="text-neutral-600">Date: {formatCalendarDate(date)}</p>
          {voided && <p className="mt-1 inline-block rounded border-2 border-neutral-900 px-2 py-0.5 text-sm font-bold tracking-widest">VOID</p>}
        </div>
      </header>
      {children}
    </article>
  );
}

function Signatures({ left, right }: { left: string; right: string }) {
  return (
    <div className="mt-12 grid grid-cols-2 gap-10 break-inside-avoid">
      <div className="border-t border-neutral-400 pt-1.5 text-xs text-neutral-600">{left}</div>
      <div className="border-t border-neutral-400 pt-1.5 text-xs text-neutral-600">{right}</div>
    </div>
  );
}

function AmountBox({ label, value, testId }: { label: string; value: string; testId: string }) {
  return (
    <div className="rounded-lg border-2 border-neutral-900 px-4 py-3 sm:text-right print:text-right">
      <p className="text-xs font-semibold tracking-wide text-neutral-500 uppercase">{label}</p>
      <p className="text-2xl font-semibold tabular-nums" data-testid={testId}>
        {value}
      </p>
    </div>
  );
}

export function PaymentReceipt({ payment }: { payment: NonNullable<Awaited<ReturnType<typeof getShopPayment>>> }) {
  const money = (v: string) => formatMoney(v, payment.business.currency);
  return (
    <Shell testId="payment-receipt" businessName={payment.business.businessName ?? "Retail Distribution"} kind="Payment receipt" number={payment.number} date={payment.date} voided={payment.status === "VOIDED"}>
      <section className="grid gap-4 border-b border-neutral-300 py-4 sm:grid-cols-[1fr_auto] print:grid-cols-[1fr_auto]">
        <div>
          <p className="text-xs font-semibold tracking-wide text-neutral-500 uppercase">Received from</p>
          <p className="text-base font-semibold" data-testid="receipt-shop">
            {payment.shop.name}
          </p>
          {payment.shop.ownerName && <p>{payment.shop.ownerName}</p>}
          {(payment.shop.address || payment.shop.city) && <p className="text-neutral-600">{[payment.shop.address, payment.shop.city].filter(Boolean).join(", ")}</p>}
          <p className="mt-2 text-neutral-600">
            Paid by {PAYMENT_METHOD_LABEL[payment.method]}
            {payment.reference ? ` · Ref. ${payment.reference}` : ""}
          </p>
        </div>
        <AmountBox label="Amount received" value={money(payment.amount)} testId="receipt-amount" />
      </section>
      <table className="mt-4 w-full border-collapse text-[13px]" data-testid="receipt-items">
        <thead>
          <tr className="border-b-2 border-neutral-900 text-left text-xs text-neutral-600">
            <th className="py-2 pr-2 font-medium">For</th>
            <th className="py-2 pr-2 font-medium">Date</th>
            <th className="py-2 pr-2 text-right font-medium">Invoice total</th>
            <th className="py-2 pr-2 text-right font-medium">Paid now</th>
            <th className="py-2 text-right font-medium">Still due</th>
          </tr>
        </thead>
        <tbody>
          {payment.items.map((i) => (
            <tr key={i.id} className="border-b border-neutral-200">
              <td className="py-2 pr-2 font-medium">{i.kind === "invoice" ? `Invoice ${i.number}` : i.opening ? `Opening balance ${i.number}` : `Balance ${i.number}`}</td>
              <td className="py-2 pr-2">{formatCalendarDate(i.date)}</td>
              <td className="py-2 pr-2 text-right tabular-nums">{money(i.total)}</td>
              <td className="py-2 pr-2 text-right tabular-nums">{money(i.applied)}</td>
              <td className="py-2 text-right tabular-nums">{money(i.outstanding)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <dl className="mt-4 ml-auto grid w-full max-w-xs grid-cols-[1fr_auto] gap-x-6 gap-y-1">
        <dt className="font-semibold">Total balance still due</dt>
        <dd className="text-right font-semibold tabular-nums" data-testid="receipt-balance">
          {money(payment.shopOutstanding)}
        </dd>
        <dd className="col-span-2 text-right text-xs text-neutral-500">as at printing</dd>
      </dl>
      {payment.notes && <p className="mt-4 whitespace-pre-line">Note: {payment.notes}</p>}
      <Signatures left={`Received by (${payment.business.businessName ?? "Retail Distribution"})`} right="Paid by (shop)" />
    </Shell>
  );
}

export function SupplierVoucher({ payment }: { payment: NonNullable<Awaited<ReturnType<typeof getSupplierPayment>>> }) {
  const money = (v: string) => formatMoney(v, payment.business.currency);
  return (
    <Shell testId="supplier-voucher" businessName={payment.business.businessName ?? "Retail Distribution"} kind="Payment voucher" number={payment.number} date={payment.date} voided={payment.status === "VOIDED"}>
      <section className="grid gap-4 border-b border-neutral-300 py-4 sm:grid-cols-[1fr_auto] print:grid-cols-[1fr_auto]">
        <div>
          <p className="text-xs font-semibold tracking-wide text-neutral-500 uppercase">Paid to</p>
          <p className="text-base font-semibold" data-testid="voucher-supplier">
            {payment.supplier.name}
          </p>
          {payment.supplier.contactPerson && <p>{payment.supplier.contactPerson}</p>}
          {payment.supplier.address && <p className="text-neutral-600">{payment.supplier.address}</p>}
          <p className="mt-2 text-neutral-600">
            Paid by {PAYMENT_METHOD_LABEL[payment.method]}
            {payment.reference ? ` · Ref. ${payment.reference}` : ""}
          </p>
        </div>
        <AmountBox label="Amount paid" value={money(payment.amount)} testId="voucher-amount" />
      </section>
      <table className="mt-4 w-full border-collapse text-[13px]" data-testid="voucher-items">
        <thead>
          <tr className="border-b-2 border-neutral-900 text-left text-xs text-neutral-600">
            <th className="py-2 pr-2 font-medium">Purchase</th>
            <th className="py-2 pr-2 font-medium">Supplier bill</th>
            <th className="py-2 pr-2 text-right font-medium">Purchase total</th>
            <th className="py-2 pr-2 text-right font-medium">Paid now</th>
            <th className="py-2 text-right font-medium">Still owed</th>
          </tr>
        </thead>
        <tbody>
          {payment.items.map((i) => (
            <tr key={i.id} className="border-b border-neutral-200">
              <td className="py-2 pr-2 font-medium">
                {i.number} <span className="font-normal text-neutral-500">({formatCalendarDate(i.date)})</span>
              </td>
              <td className="py-2 pr-2">{i.kind === "opening" ? "Opening balance" : (i.supplierRef ?? "—")}</td>
              <td className="py-2 pr-2 text-right tabular-nums">{money(i.total)}</td>
              <td className="py-2 pr-2 text-right tabular-nums">{money(i.applied)}</td>
              <td className="py-2 text-right tabular-nums">{money(i.outstanding)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {payment.notes && <p className="mt-4 whitespace-pre-line">Note: {payment.notes}</p>}
      <Signatures left="Authorized by" right={`Received by (${payment.supplier.name})`} />
    </Shell>
  );
}

export function AdjustmentNote({ adjustment }: { adjustment: NonNullable<Awaited<ReturnType<typeof getShopAdjustment>>> }) {
  const money = (v: string) => formatMoney(v, adjustment.business.currency);
  const kind = adjustment.direction === "REDUCTION" ? "Credit note (balance reduction)" : "Debit note (balance increase)";
  return (
    <Shell testId="adjustment-note" businessName={adjustment.business.businessName ?? "Retail Distribution"} kind={kind} number={adjustment.number} date={adjustment.date} voided={false}>
      <section className="grid gap-4 border-b border-neutral-300 py-4 sm:grid-cols-[1fr_auto] print:grid-cols-[1fr_auto]">
        <div>
          <p className="text-xs font-semibold tracking-wide text-neutral-500 uppercase">Shop</p>
          <p className="text-base font-semibold">{adjustment.shop.name}</p>
          <p className="mt-2">
            {ADJUSTMENT_TYPE_LABEL[adjustment.type]}
            {adjustment.reversalOf ? ` of ${adjustment.reversalOf.number}` : ""} · {DIRECTION_LABEL[adjustment.direction]}
          </p>
          <p className="text-neutral-600">Reason: {adjustment.reason}</p>
        </div>
        <AmountBox label={adjustment.direction === "REDUCTION" ? "Balance reduced by" : "Balance increased by"} value={money(adjustment.amount)} testId="note-amount" />
      </section>
      <dl className="mt-4 grid max-w-sm grid-cols-[1fr_auto] gap-x-6 gap-y-1">
        <dt className="text-neutral-600">Balance before</dt>
        <dd className="text-right tabular-nums">{money(adjustment.before)}</dd>
        <dt className="font-semibold">Balance after</dt>
        <dd className="text-right font-semibold tabular-nums">{money(adjustment.after)}</dd>
      </dl>
      {adjustment.appliedTo.length > 0 && <p className="mt-3 text-neutral-600">Applied to: {adjustment.appliedTo.map((a) => `${a.number} (${money(a.amount)})`).join(", ")}</p>}
      {adjustment.reversedBy && <p className="mt-3 font-medium">Reversed by {adjustment.reversedBy.number}.</p>}
      <p className="mt-3 text-xs text-neutral-500">This is not a payment: no money changed hands.</p>
      <Signatures left="Authorized signature" right="Acknowledged by (shop)" />
    </Shell>
  );
}
