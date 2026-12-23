import Link from "next/link";
import { CheckCircle2, CircleAlert, PackageX } from "lucide-react";
import { cn } from "cn";
import { formatCount, formatMoney } from "@/lib/format";

/**
 * Ranked horizontal bars (one series, so no legend): label on the left, value
 * printed at the end of each bar in text colour, exact value on hover.
 */
export function BarList({ items, currency, empty, testId }: { items: { id: string; label: string; sublabel?: string | null; value: number; href?: string }[]; currency: string; empty: string; testId?: string }) {
  if (items.length === 0) return <p className="flex h-24 items-center justify-center rounded-lg border border-dashed text-sm text-muted-foreground">{empty}</p>;
  const max = Math.max(...items.map((i) => i.value), 1);
  return (
    <ul className="flex flex-col gap-2.5" data-testid={testId}>
      {items.map((item) => {
        const body = (
          <span className="flex flex-col gap-1">
            <span className="flex items-baseline justify-between gap-3 text-sm">
              <span className="min-w-0 truncate">
                {item.label}
                {item.sublabel && (
                  <span className="ml-1.5 text-xs text-muted-foreground" lang="si">
                    {item.sublabel}
                  </span>
                )}
              </span>
              <span className="shrink-0 font-medium tabular-nums" data-testid="bar-value">
                {formatMoney(item.value, currency)}
              </span>
            </span>
            <span className="h-2 overflow-hidden rounded-full bg-muted" aria-hidden>
              <span className="block h-full rounded-full bg-series-1" style={{ width: `${Math.max(2, (item.value / max) * 100)}%` }} />
            </span>
          </span>
        );
        return (
          <li key={item.id} title={`${item.label}: ${formatMoney(item.value, currency)}`} data-testid="bar-item">
            {item.href ? (
              <Link href={item.href} className="block rounded-md outline-none hover:opacity-80 focus-visible:ring-3 focus-visible:ring-ring/50">
                {body}
              </Link>
            ) : (
              body
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** Stock status as one segmented bar; each status carries an icon, label and count (never colour alone). */
export function StockStatusBar({ inStock, low, out }: { inStock: number; low: number; out: number }) {
  const total = inStock + low + out;
  const parts = [
    { key: "in", label: "In stock", value: inStock, bar: "bg-status-good", icon: CheckCircle2, iconClass: "text-status-good" },
    { key: "low", label: "Low stock", value: low, bar: "bg-status-warning", icon: CircleAlert, iconClass: "text-status-warning" },
    { key: "out", label: "Out of stock", value: out, bar: "bg-status-critical", icon: PackageX, iconClass: "text-status-critical" },
  ];
  if (total === 0) return <p className="text-sm text-muted-foreground">No active products.</p>;
  return (
    <div className="flex flex-col gap-3" data-testid="stock-status">
      <div className="flex h-3 gap-[2px] overflow-hidden rounded-full" aria-hidden>
        {parts
          .filter((p) => p.value > 0)
          .map((p) => (
            <span key={p.key} className={cn("h-full first:rounded-l-full last:rounded-r-full", p.bar)} style={{ width: `${(p.value / total) * 100}%` }} title={`${p.label}: ${p.value}`} />
          ))}
      </div>
      <ul className="grid grid-cols-3 gap-2 text-sm">
        {parts.map((p) => (
          <li key={p.key} className="flex flex-col" data-testid={`stock-status-${p.key}`}>
            <span className="flex items-center gap-1.5 text-muted-foreground">
              <p.icon className={cn("size-3.5", p.iconClass)} aria-hidden />
              {p.label}
            </span>
            <span className="text-lg font-semibold tabular-nums">{formatCount(p.value)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
