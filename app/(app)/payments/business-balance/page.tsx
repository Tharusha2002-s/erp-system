import { Suspense } from "react";
import { randomUUID } from "node:crypto";
import type { Metadata } from "next";
import Link from "next/link";
import { Landmark, Undo2 } from "lucide-react";
import { BalanceEntryForm, OpeningBalanceForm } from "@/components/business-balance/entry-forms";
import { Money } from "@/components/finance/parts";
import { ReasonDialog } from "@/components/finance/reason-dialog";
import { ListCard, ListEmpty, Pagination } from "@/components/list/list-parts";
import { ListSkeleton, PageIntro } from "@/components/page-parts";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getCurrentUser } from "@/lib/auth/dal";
import { getBusinessContext } from "@/lib/business-context";
import { createBusinessBalanceEntry, reverseBusinessBalanceEntry } from "@/lib/business-balance/actions";
import { getBusinessBalance, getBusinessBalanceHistory } from "@/lib/business-balance/queries";
import { HISTORY_KIND_LABEL } from "@/lib/business-balance/rules";
import { formatCalendarDate, formatCount, formatMoney } from "@/lib/format";
import { PAGE_SIZE, first } from "@/lib/list-params";
import { calendarDateIn } from "@/lib/time";

export const metadata: Metadata = { title: "Business balance" };

/**
 * Business balance management (T129): the balance the owner controls by hand,
 * separate from the cashbook. Summary, the opening balance, the "Add balance
 * entry" form and the full history with a running balance.
 */
export default function BusinessBalancePage({ searchParams }: PageProps<"/payments/business-balance">) {
  return (
    <>
      <PageIntro description="A balance you control by hand. Only your entries add to it (choose Cash or Sales revenue); money paid to suppliers and expenses reduce it. Invoices, sales and shop payments never change it on their own, and nothing here is written to the cashbook." />
      <Suspense fallback={<ListSkeleton />}>
        <Content searchParams={searchParams} />
      </Suspense>
    </>
  );
}

function Figure({ label, value, currency, testId, hint, strong }: { label: string; value: string; currency: string; testId: string; hint?: string; strong?: boolean }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className={strong ? "text-xl font-semibold" : "font-medium"}>
        <Money value={value} currency={currency} testId={testId} />
      </dd>
      {hint && <dd className="text-xs text-muted-foreground">{hint}</dd>}
    </div>
  );
}

async function Content({ searchParams }: { searchParams: PageProps<"/payments/business-balance">["searchParams"] }) {
  const raw = await searchParams;
  const page = Math.max(1, Number.parseInt(first(raw, "page"), 10) || 1);
  const [b, history, { currency, timezone }, user] = await Promise.all([getBusinessBalance(), getBusinessBalanceHistory(page), getBusinessContext(), getCurrentUser()]);
  const today = calendarDateIn(timezone);
  const rs = (value: string) => formatMoney(value, currency);
  const plural = (n: number, word: string) => `${formatCount(n)} ${word}${n === 1 ? "" : "s"}`;

  return (
    <div className="flex flex-col gap-5">
      <section aria-labelledby="balance-summary" className="flex flex-col gap-3 rounded-xl border bg-card p-4" data-testid="balance-summary">
        <h2 id="balance-summary" className="text-sm font-semibold">
          Business balance now
        </h2>
        <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Figure label="Current business balance" value={b.current} currency={currency} testId="balance-current" strong />
          <Figure
            label="Opening business balance"
            value={b.opening}
            currency={currency}
            testId="balance-opening"
            hint={b.openingEntry ? `${b.openingEntry.number} · ${formatCalendarDate(b.openingEntry.day)}` : "Not set yet"}
          />
          <Figure label="Sales revenue moved in" value={b.salesMoved} currency={currency} testId="balance-sales-moved" hint="Your Sales revenue entries (add − deduct)" />
          <Figure label="Cash moved in" value={b.cashMoved} currency={currency} testId="balance-cash-moved" hint="Your Cash entries (add − deduct)" />
          <Figure label="Paid to suppliers" value={b.supplierPayments} currency={currency} testId="balance-supplier-payments" hint={`${plural(b.supplierPaymentCount, "supplier payment")} · deducted`} />
          <Figure label="Expenses" value={b.expenses} currency={currency} testId="balance-expenses" hint={`${plural(b.expenseCount, "expense")} · deducted`} />
          <Figure label="Total sales revenue" value={b.totalSales} currency={currency} testId="balance-total-sales" hint={`${plural(b.invoiceCount, "valid invoice")} · never added on its own`} />
          <Figure label="Sales revenue not yet moved" value={b.salesNotMoved} currency={currency} testId="balance-sales-not-moved" hint="Total sales revenue − sales revenue moved in" />
        </dl>
        <p className="text-xs text-muted-foreground">
          Current = opening {rs(b.opening)} + sales revenue moved in {rs(b.salesMoved)} + cash moved in {rs(b.cashMoved)} − paid to suppliers {rs(b.supplierPayments)} − expenses {rs(b.expenses)}. For comparison, the cashbook has an opening cash balance of {rs(b.openingCash)} and{" "}
          {rs(b.moneyReceived)} received from shops ({plural(b.moneyReceivedCount, "payment")});{" "}
          <Link href="/reports/view?report=cashbook" className="underline underline-offset-2">
            see the Cashbook report
          </Link>
          .
        </p>
      </section>

      {!b.openingEntry && (
        <Card>
          <CardContent>
            <OpeningBalanceForm action={createBusinessBalanceEntry} requestId={randomUUID()} today={today} suggested={b.openingCash} currency={currency} />
          </CardContent>
        </Card>
      )}

      <Card>
        <CardContent>
          <BalanceEntryForm action={createBusinessBalanceEntry} requestId={randomUUID()} today={today} recordedBy={user.name} currency={currency} salesNotMoved={b.salesNotMoved} />
        </CardContent>
      </Card>

      <ListCard toolbar={<h2 className="px-1 text-sm font-semibold">Business balance history</h2>}>
        {history.rows.length === 0 ? (
          <ListEmpty filtered={false} icon={Landmark} noun="business balance entries" createHint="Set the opening balance, then add entries; supplier payments and expenses appear here as they are paid." />
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-4">Date</TableHead>
                  <TableHead>Number</TableHead>
                  <TableHead>Source</TableHead>
                  <TableHead>Description</TableHead>
                  <TableHead className="text-right">Change</TableHead>
                  <TableHead className="text-right">Balance after</TableHead>
                  <TableHead>Recorded by</TableHead>
                  <TableHead className="pr-4">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {history.rows.map((r) => {
                  const added = !r.change.startsWith("-");
                  return (
                    <TableRow key={r.key} data-testid="balance-row">
                      <TableCell className="pl-4 whitespace-nowrap">{formatCalendarDate(r.day)}</TableCell>
                      <TableCell className="whitespace-nowrap font-medium">
                        {r.href ? (
                          <Link href={r.href} className="hover:underline">
                            {r.number}
                          </Link>
                        ) : (
                          r.number
                        )}
                      </TableCell>
                      <TableCell className="text-sm whitespace-nowrap" data-testid="balance-row-kind">
                        {HISTORY_KIND_LABEL[r.kind]}
                        <span className="block text-xs text-muted-foreground">
                          {r.entryId ? (added ? "Add" : "Deduct") : "Paid out"}
                          {r.reversal ? " · reversal" : r.reversed ? " · reversed" : ""}
                        </span>
                      </TableCell>
                      <TableCell className="max-w-80 text-sm">{r.description}</TableCell>
                      <TableCell className="text-right whitespace-nowrap tabular-nums" data-testid="balance-row-change">
                        {added ? "+" : "−"}
                        {formatMoney(r.change.replace(/^-/, ""), currency)}
                      </TableCell>
                      <TableCell className="text-right font-medium">
                        <Money value={r.balance} currency={currency} testId="balance-row-balance" />
                      </TableCell>
                      <TableCell className="text-sm whitespace-nowrap">{r.createdBy ?? <span className="text-muted-foreground">—</span>}</TableCell>
                      <TableCell className="pr-4">
                        {r.entryId && !r.reversal && !r.reversed && (
                          <ReasonDialog
                            id={r.entryId}
                            action={reverseBusinessBalanceEntry}
                            trigger="Reverse"
                            icon={<Undo2 aria-hidden />}
                            title={`Reverse ${r.number}?`}
                            description="A new entry with the opposite effect is added. The original stays in the history; no cash, sale or payment changes."
                            confirmLabel="Reverse entry"
                            destructive={false}
                          />
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
        <Pagination pathname="/payments/business-balance" searchParams={raw} page={history.page} pageCount={history.pages} total={history.total} pageSize={PAGE_SIZE} noun="rows" />
      </ListCard>
    </div>
  );
}
