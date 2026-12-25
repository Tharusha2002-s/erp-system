import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { PrintButton } from "@/components/inventory/print-button";
import { DateFilter } from "@/components/list/list-controls";
import type { getShopStatement } from "@/lib/finance/queries";
import { formatCalendarDate, formatMoney } from "@/lib/format";

/** Shop account statement: opening balance, every invoice, payment and adjustment, running and closing balance. */
export function StatementView({ st, backHref, today }: { st: NonNullable<Awaited<ReturnType<typeof getShopStatement>>>; backHref?: string; today: string }) {
  const money = (v: string) => formatMoney(v, st.currency);
  return (
    <div className="flex flex-col gap-4">
      {backHref && (
        <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
          <Link href={backHref} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
            <ArrowLeft className="size-4" aria-hidden />
            Back to account
          </Link>
          <div className="flex flex-wrap items-center gap-2">
            <DateFilter param="from" label="From" max={today} />
            <span className="text-muted-foreground" aria-hidden>
              –
            </span>
            <DateFilter param="to" label="To" max={today} />
            <PrintButton />
          </div>
        </div>
      )}
      <article className="paper mx-auto w-full max-w-[210mm] rounded-xl border bg-white p-5 text-[13px] text-neutral-900 sm:p-8 print:max-w-none print:rounded-none print:border-0 print:p-0" data-testid="statement">
        <style>{"@page { size: A4; margin: 12mm; }"}</style>
        <header className="flex flex-col gap-3 border-b border-neutral-300 pb-4 sm:flex-row sm:justify-between print:flex-row">
          <div>
            <p className="text-lg font-semibold">{st.businessName}</p>
            <p className="text-neutral-600">Statement of account</p>
          </div>
          <div className="sm:text-right print:text-right">
            <p className="text-base font-semibold">{st.shop.name}</p>
            {(st.shop.address || st.shop.city) && <p className="text-neutral-600">{[st.shop.address, st.shop.city].filter(Boolean).join(", ")}</p>}
            <p className="text-neutral-600">
              {formatCalendarDate(st.from)} – {formatCalendarDate(st.to)}
            </p>
          </div>
        </header>
        <div className="overflow-x-auto print:overflow-visible">
          <table className="mt-4 w-full min-w-[36rem] border-collapse print:min-w-0" data-testid="statement-table">
            <thead>
              <tr className="border-b-2 border-neutral-900 text-left text-xs text-neutral-600">
                <th className="py-2 pr-2 font-medium">Date</th>
                <th className="py-2 pr-2 font-medium">Reference</th>
                <th className="py-2 pr-2 font-medium">Details</th>
                <th className="py-2 pr-2 text-right font-medium">Charges</th>
                <th className="py-2 pr-2 text-right font-medium">Credits</th>
                <th className="py-2 text-right font-medium">Balance</th>
              </tr>
            </thead>
            <tbody>
              <tr className="border-b border-neutral-200 font-medium">
                <td className="py-1.5 pr-2" colSpan={5}>
                  Opening balance
                </td>
                <td className="py-1.5 text-right whitespace-nowrap tabular-nums" data-testid="statement-opening">
                  {money(st.opening)}
                </td>
              </tr>
              {st.lines.map((l) => (
                <tr key={`${l.reference}-${l.at}`} className="border-b border-neutral-200 align-top" data-testid="statement-line">
                  <td className="py-1.5 pr-2 whitespace-nowrap">{formatCalendarDate(l.day)}</td>
                  <td className="py-1.5 pr-2 whitespace-nowrap">
                    {l.href ? (
                      <Link href={l.href} className="hover:underline print:no-underline">
                        {l.reference}
                      </Link>
                    ) : (
                      l.reference
                    )}
                  </td>
                  <td className="py-1.5 pr-2">{l.description}</td>
                  <td className="py-1.5 pr-2 text-right whitespace-nowrap tabular-nums">{l.debit ? money(l.debit) : ""}</td>
                  <td className="py-1.5 pr-2 text-right whitespace-nowrap tabular-nums">{l.credit ? money(l.credit) : ""}</td>
                  <td className="py-1.5 text-right whitespace-nowrap tabular-nums">{money(l.balance)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-neutral-900 font-semibold">
                <td className="py-2 pr-2" colSpan={3}>
                  Closing balance
                </td>
                <td className="py-2 pr-2 text-right whitespace-nowrap tabular-nums">{money(st.debits)}</td>
                <td className="py-2 pr-2 text-right whitespace-nowrap tabular-nums">{money(st.credits)}</td>
                <td className="py-2 text-right whitespace-nowrap tabular-nums" data-testid="statement-closing">
                  {money(st.closing)}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
        {st.lines.length === 0 && <p className="mt-3 text-neutral-500">No transactions in this period.</p>}
        <p className="mt-4 text-xs text-neutral-500">Charges: invoices and balance increases. Credits: payments and balance reductions (discounts, write-offs, corrections). Voided invoices and payments are not shown.</p>
      </article>
    </div>
  );
}
