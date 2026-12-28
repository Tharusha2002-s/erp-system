import Link from "next/link";
import { ArrowUpRight, Landmark } from "lucide-react";
import { cn } from "cn";
import { RefreshWhenVisible } from "@/components/finance/refresh-when-visible";
import { Skeleton } from "@/components/ui/skeleton";
import { getBusinessContext } from "@/lib/business-context";
import { getBusinessBalance } from "@/lib/business-balance/queries";
import { formatCalendarDate, formatMoney } from "@/lib/format";

/**
 * The business balance (T129) on the Purchases page (owner's request, 28 Dec
 * 2026; replaces the cashbook's "Available cash balance" card): what the
 * business has to buy with, as the owner keeps it. Paying a supplier lowers
 * it; credit and "Already paid" purchases don't (no money is paid in the ERP).
 * The same figures as the Business balance page; refreshed while the page
 * stays open.
 */
export async function BusinessBalanceCard() {
  const [b, { currency }] = await Promise.all([getBusinessBalance(), getBusinessContext()]);
  const money = (value: string) => formatMoney(value, currency);
  const negative = b.current.startsWith("-");
  const items = [
    { label: "Opening", value: b.opening, testId: "bb-card-opening" },
    { label: "Sales revenue in", value: b.salesMoved, testId: "bb-card-sales" },
    { label: "Cash in", value: b.cashMoved, testId: "bb-card-cash" },
    { label: "Paid to suppliers", value: b.supplierPayments, testId: "bb-card-suppliers", out: true },
    { label: "Expenses", value: b.expenses, testId: "bb-card-expenses", out: true },
  ];
  return (
    <section className="flex flex-col gap-4 rounded-xl border bg-card p-4 lg:flex-row lg:items-center lg:justify-between" aria-labelledby="business-balance-title" data-testid="business-balance-card">
      <RefreshWhenVisible />
      <div className="flex items-start gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted" aria-hidden>
          <Landmark className="size-5" />
        </span>
        <div className="flex flex-col gap-0.5">
          <h2 id="business-balance-title" className="text-sm font-medium text-muted-foreground">
            Business balance
          </h2>
          <p className={cn("text-3xl font-semibold tracking-tight tabular-nums", negative && "text-destructive")} data-testid="bb-card-current">
            {money(b.current)}
          </p>
          <p className="text-xs text-muted-foreground">
            {b.openingEntry ? (
              `Opening ${b.openingEntry.number} · ${formatCalendarDate(b.openingEntry.day)}`
            ) : (
              <>
                No opening balance yet.{" "}
                <Link href="/payments/business-balance" className="font-medium text-foreground hover:underline">
                  Set the opening balance
                </Link>
              </>
            )}
          </p>
        </div>
      </div>
      <dl className="grid grid-cols-3 gap-x-6 gap-y-2 text-sm sm:grid-cols-5 lg:text-right">
        {items.map((item) => (
          <div key={item.label} className="flex flex-col">
            <dt className="text-xs text-muted-foreground">{item.label}</dt>
            <dd className="font-medium tabular-nums" data-testid={item.testId}>
              {item.out && Number(item.value) !== 0 ? "−" : ""}
              {money(item.value)}
            </dd>
          </div>
        ))}
        <p className="col-span-3 mt-1 text-xs text-muted-foreground sm:col-span-5">
          Opening + your entries − paid to suppliers − expenses. Credit and already paid purchases don&apos;t change it.{" "}
          <Link href="/payments/business-balance" className="inline-flex items-center gap-0.5 font-medium text-foreground hover:underline">
            Business balance
            <ArrowUpRight className="size-3.5" aria-hidden />
          </Link>
        </p>
      </dl>
    </section>
  );
}

export function BusinessBalanceSkeleton() {
  return (
    <div className="flex flex-col gap-4 rounded-xl border bg-card p-4 lg:flex-row lg:items-center lg:justify-between" aria-hidden>
      <div className="flex items-center gap-3">
        <Skeleton className="size-10 rounded-lg" />
        <div className="flex flex-col gap-2">
          <Skeleton className="h-4 w-40" />
          <Skeleton className="h-8 w-48" />
        </div>
      </div>
      <Skeleton className="h-12 w-full lg:w-[28rem]" />
    </div>
  );
}
