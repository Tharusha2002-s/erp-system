import Link from "next/link";
import { ArrowUpRight, Wallet } from "lucide-react";
import { cn } from "cn";
import { Skeleton } from "@/components/ui/skeleton";
import { getBusinessContext } from "@/lib/business-context";
import { getCashPosition } from "@/lib/finance/queries";
import { formatDateTime, formatMoney } from "@/lib/format";
import { RefreshWhenVisible } from "./refresh-when-visible";

/**
 * The business's available cash, from the cashbook (getCashPosition): the same
 * figure as the Cashbook's closing balance. Payments, expenses, voids and
 * reversals move it; credit and "Already paid" purchases never do (they write
 * no cashbook entry). Server-rendered on every visit and refreshed while the
 * page stays open (RefreshWhenVisible).
 */
export async function CashPositionCard() {
  const [cash, { currency, timezone }] = await Promise.all([getCashPosition(), getBusinessContext()]);
  const money = (value: string) => formatMoney(value, currency);
  const negative = cash.available.startsWith("-");
  return (
    <section className="flex flex-col gap-4 rounded-xl border bg-card p-4 sm:flex-row sm:items-center sm:justify-between" aria-labelledby="cash-position-title" data-testid="cash-position">
      <RefreshWhenVisible />
      <div className="flex items-start gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted" aria-hidden>
          <Wallet className="size-5" />
        </span>
        <div className="flex flex-col gap-0.5">
          <h2 id="cash-position-title" className="text-sm font-medium text-muted-foreground">
            Available cash balance
          </h2>
          <p className={cn("text-3xl font-semibold tracking-tight tabular-nums", negative && "text-destructive")} data-testid="cash-available">
            {money(cash.available)}
          </p>
          <p className="text-xs text-muted-foreground">
            {cash.entries === 0 ? (
              <>
                No cash recorded yet.{" "}
                <Link href="/payments/cashbook/new" className="font-medium text-foreground hover:underline">
                  Record the opening balance
                </Link>
              </>
            ) : (
              <>
                Updated {formatDateTime(cash.asOf, timezone)}
                {cash.lastEntryAt ? ` · last cash entry ${formatDateTime(cash.lastEntryAt, timezone)}` : ""}
              </>
            )}
          </p>
        </div>
      </div>
      <dl className="grid grid-cols-3 gap-x-6 gap-y-1 text-sm sm:text-right">
        <div className="flex flex-col">
          <dt className="text-xs text-muted-foreground">Opening balance</dt>
          <dd className="font-medium tabular-nums" data-testid="cash-opening">
            {money(cash.opening)}
          </dd>
        </div>
        <div className="flex flex-col">
          <dt className="text-xs text-muted-foreground">Money in</dt>
          <dd className="font-medium tabular-nums" data-testid="cash-money-in">
            {money(cash.moneyIn)}
          </dd>
        </div>
        <div className="flex flex-col">
          <dt className="text-xs text-muted-foreground">Money out</dt>
          <dd className="font-medium tabular-nums" data-testid="cash-money-out">
            {money(cash.moneyOut)}
          </dd>
        </div>
        <p className="col-span-3 mt-1 text-xs text-muted-foreground">
          Opening + money in − money out. Credit and already paid purchases don&apos;t change it.{" "}
          <Link href="/payments/cashbook" className="inline-flex items-center gap-0.5 font-medium text-foreground hover:underline">
            Cashbook
            <ArrowUpRight className="size-3.5" aria-hidden />
          </Link>
        </p>
      </dl>
    </section>
  );
}

export function CashPositionSkeleton() {
  return (
    <div className="flex flex-col gap-4 rounded-xl border bg-card p-4 sm:flex-row sm:items-center sm:justify-between" aria-hidden>
      <div className="flex items-center gap-3">
        <Skeleton className="size-10 rounded-lg" />
        <div className="flex flex-col gap-2">
          <Skeleton className="h-4 w-40" />
          <Skeleton className="h-8 w-48" />
        </div>
      </div>
      <Skeleton className="h-12 w-full sm:w-80" />
    </div>
  );
}
