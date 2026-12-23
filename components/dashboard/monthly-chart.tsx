"use client";

import { useId, useState } from "react";
import { cn } from "cn";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { MonthlyPoint } from "@/lib/dashboard/queries";
import { formatMoney, formatMoneyTick, formatMonthKey } from "@/lib/format";

/** Clean axis ticks (0 / 1,000 / 2,000 ...) covering `max`. */
function niceScale(max: number, tickCount = 4): { top: number; ticks: number[] } {
  if (max <= 0) return { top: 1, ticks: [0] };
  const rough = max / tickCount;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * magnitude).find((s) => s >= rough) ?? 10 * magnitude;
  const top = Math.ceil(max / step) * step;
  const ticks: number[] = [];
  for (let value = 0; value <= top + step / 2; value += step) ticks.push(Math.round(value * 100) / 100);
  return { top, ticks };
}

/**
 * Single-series monthly column chart (one hue, so no legend; the card title
 * names the series). Hover or keyboard focus shows each month's exact amount;
 * the current month's figure is shown in the card header (an in-plot label
 * collided with taller neighbouring bars); a table view carries every value.
 */
export function MonthlyChart({
  points,
  currency,
  seriesLabel,
}: {
  points: MonthlyPoint[];
  currency: string;
  seriesLabel: string;
}) {
  const [active, setActive] = useState<number | null>(null);
  const tableId = useId();
  const { top, ticks } = niceScale(Math.max(...points.map((p) => p.value)));
  const last = points.length - 1;

  return (
    <div className="flex flex-col gap-3">
      {/* Top margin leaves room for the top tick label above the plot. */}
      <div className="mt-3 flex gap-2">
        {/* Y axis */}
        <div className="relative h-48 w-14 shrink-0 text-right text-[11px] text-muted-foreground tabular-nums" aria-hidden>
          {ticks.map((tick) => (
            <span key={tick} className="absolute right-0 -translate-y-1/2" style={{ bottom: `${(tick / top) * 100}%` }}>
              {formatMoneyTick(tick, currency)}
            </span>
          ))}
        </div>

        <div className="min-w-0 flex-1">
          {/* Plot */}
          <div
            className="relative h-48"
            role="group"
            aria-label={`${seriesLabel} per month, last 12 months`}
            onPointerLeave={() => setActive(null)}
          >
            {/* Hairline, solid, recessive gridlines */}
            {ticks.map((tick) => (
              <div
                key={tick}
                className={cn("absolute inset-x-0 border-t", tick === 0 ? "border-border" : "border-border/60")}
                style={{ bottom: `${(tick / top) * 100}%` }}
                aria-hidden
              />
            ))}

            <div className="absolute inset-0 flex">
              {points.map((point, index) => {
                const heightPct = (point.value / top) * 100;
                const isActive = active === index;
                const align = index < 2 ? "left-0" : index > last - 2 ? "right-0" : "left-1/2 -translate-x-1/2";
                return (
                  <button
                    key={point.month}
                    type="button"
                    className="group relative flex h-full flex-1 cursor-default items-end justify-center outline-none"
                    aria-label={`${formatMonthKey(point.month, "long")}: ${formatMoney(point.amount, currency)}`}
                    onPointerEnter={() => setActive(index)}
                    onFocus={() => setActive(index)}
                    onBlur={() => setActive(null)}
                  >
                    {/* Column: <= 24px, 4px rounded data end, square at the baseline */}
                    <span
                      className={cn(
                        "block w-[min(24px,60%)] rounded-t-[4px] bg-series-1 transition-opacity",
                        point.value > 0 && "min-h-[2px]",
                        active !== null && !isActive && "opacity-60",
                        "group-focus-visible:ring-3 group-focus-visible:ring-ring/50",
                      )}
                      style={{ height: `${heightPct}%` }}
                    />

                    {/* Tooltip: value leads, month follows */}
                    {isActive && (
                      <span
                        role="tooltip"
                        className={cn(
                          "pointer-events-none absolute z-10 flex flex-col rounded-md border bg-popover px-2.5 py-1.5 text-left shadow-md",
                          align,
                        )}
                        style={{ bottom: `calc(${Math.min(heightPct, 80)}% + 8px)` }}
                      >
                        <span className="text-sm font-semibold whitespace-nowrap text-popover-foreground tabular-nums">
                          {formatMoney(point.amount, currency)}
                        </span>
                        <span className="text-xs whitespace-nowrap text-muted-foreground">
                          {seriesLabel} · {formatMonthKey(point.month, "long")}
                        </span>
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* X axis */}
          <div className="mt-1.5 flex text-[10px] text-muted-foreground sm:text-[11px]" aria-hidden>
            {points.map((point, index) => (
              <span key={point.month} className={cn("flex-1 text-center", index % 2 === 1 && "max-sm:invisible")}>
                {formatMonthKey(point.month)}
              </span>
            ))}
          </div>
        </div>
      </div>

      {/* Table view: every value reachable without hovering */}
      <details className="group/details text-sm">
        <summary className="cursor-pointer text-xs font-medium text-muted-foreground select-none hover:text-foreground" aria-controls={tableId}>
          View as table
        </summary>
        <div id={tableId} className="mt-2 max-h-64 overflow-y-auto rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Month</TableHead>
                <TableHead className="text-right">{seriesLabel}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {points.map((point) => (
                <TableRow key={point.month}>
                  <TableCell>{formatMonthKey(point.month, "long")}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatMoney(point.amount, currency)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </details>
    </div>
  );
}
