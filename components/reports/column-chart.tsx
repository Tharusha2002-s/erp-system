"use client";

import { useId, useState } from "react";
import { cn } from "cn";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatCalendarDate, formatMoney, formatMoneyTick, formatMonthKey } from "@/lib/format";

export type ChartSeries = { key: string; label: string; colorClass: string };
export type ChartPoint = { bucket: string; values: Record<string, number> };

function niceScale(min: number, max: number, tickCount = 4) {
  const span = Math.max(max, 0) - Math.min(min, 0);
  if (span <= 0) return { lo: 0, hi: 1, ticks: [0] };
  const rough = span / tickCount;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * magnitude).find((s) => s >= rough) ?? 10 * magnitude;
  const lo = Math.floor(Math.min(min, 0) / step) * step;
  const hi = Math.ceil(Math.max(max, 0) / step) * step;
  const ticks: number[] = [];
  for (let v = lo; v <= hi + step / 2; v += step) ticks.push(Math.round(v * 100) / 100);
  return { lo, hi, ticks };
}

export function bucketLabel(bucket: string, grain: "day" | "week" | "month", long = false) {
  if (grain === "month") return formatMonthKey(bucket.slice(0, 7), long ? "long" : "short");
  if (grain === "week") return long ? `Week of ${formatCalendarDate(bucket)}` : formatCalendarDate(bucket).replace(/ \d{4}$/, "");
  return long ? formatCalendarDate(bucket) : String(Number(bucket.slice(8, 10)));
}

/**
 * Columns per day / week / month for one or two series (two get a legend).
 * Hover or keyboard focus shows the bucket's exact values; a table view
 * carries every value; negative values (a loss) hang below the zero line.
 */
export function ColumnChart({ points, series, grain, currency, label, testId }: { points: ChartPoint[]; series: ChartSeries[]; grain: "day" | "week" | "month"; currency: string; label: string; testId?: string }) {
  const [active, setActive] = useState<number | null>(null);
  const [showTable, setShowTable] = useState(false);
  const tableId = useId();
  const all = points.flatMap((p) => series.map((s) => p.values[s.key] ?? 0));
  const empty = all.every((v) => v === 0);
  const { lo, hi, ticks } = niceScale(Math.min(...all, 0), Math.max(...all, 0));
  const span = hi - lo;
  const zeroPct = ((0 - lo) / span) * 100;
  const labelEvery = Math.ceil(points.length / 12);

  return (
    <div className="flex flex-col gap-3" data-testid={testId}>
      {series.length > 1 && (
        <ul className="flex flex-wrap gap-4 text-xs text-muted-foreground" aria-label="Legend">
          {series.map((s) => (
            <li key={s.key} className="flex items-center gap-1.5">
              <span className={cn("size-2.5 rounded-sm", s.colorClass)} aria-hidden />
              {s.label}
            </li>
          ))}
        </ul>
      )}
      {empty ? (
        <p className="flex h-40 items-center justify-center rounded-lg border border-dashed text-sm text-muted-foreground">No data in this period.</p>
      ) : (
        <div className="mt-4 flex gap-2">
          <div className="relative h-44 w-14 shrink-0 text-right text-[11px] text-muted-foreground tabular-nums" aria-hidden>
            {ticks.map((t) => (
              <span key={t} className="absolute right-0 -translate-y-1/2" style={{ bottom: `${((t - lo) / span) * 100}%` }}>
                {formatMoneyTick(t, currency)}
              </span>
            ))}
          </div>
          <div className="min-w-0 flex-1">
            <div className="relative h-44" role="group" aria-label={label} onPointerLeave={() => setActive(null)}>
              {ticks.map((t) => (
                <div key={t} className={cn("absolute inset-x-0 border-t", t === 0 ? "border-border" : "border-border/50")} style={{ bottom: `${((t - lo) / span) * 100}%` }} aria-hidden />
              ))}
              <div className="absolute inset-0 flex">
                {points.map((p, i) => {
                  const isActive = active === i;
                  const align = i < 2 ? "left-0" : i > points.length - 3 ? "right-0" : "left-1/2 -translate-x-1/2";
                  return (
                    <button
                      key={p.bucket}
                      type="button"
                      className="group relative flex h-full min-w-0 flex-1 items-stretch justify-center gap-px px-[1px] outline-none sm:px-0.5"
                      onPointerEnter={() => setActive(i)}
                      onFocus={() => setActive(i)}
                      onBlur={() => setActive(null)}
                      aria-label={`${bucketLabel(p.bucket, grain, true)}: ${series.map((s) => `${s.label} ${formatMoney(p.values[s.key] ?? 0, currency)}`).join(", ")}`}
                    >
                      {series.map((s) => {
                        const v = p.values[s.key] ?? 0;
                        const h = (Math.abs(v) / span) * 100;
                        return (
                          <span key={s.key} className="relative h-full w-full max-w-6">
                            <span
                              className={cn("absolute inset-x-0", s.colorClass, v >= 0 ? "rounded-t-[3px]" : "rounded-b-[3px]", isActive ? "opacity-100" : active === null ? "opacity-90" : "opacity-50")}
                              style={v >= 0 ? { bottom: `${zeroPct}%`, height: `${h}%` } : { top: `${100 - zeroPct}%`, height: `${h}%` }}
                            />
                          </span>
                        );
                      })}
                      {isActive && (
                        <span className={cn("pointer-events-none absolute -top-2 z-10 -translate-y-full rounded-md border bg-popover px-2 py-1.5 text-left text-xs whitespace-nowrap text-popover-foreground shadow-md", align)}>
                          <span className="block font-medium">{bucketLabel(p.bucket, grain, true)}</span>
                          {series.map((s) => (
                            <span key={s.key} className="flex items-center gap-1.5 tabular-nums">
                              <span className={cn("size-2 rounded-sm", s.colorClass)} aria-hidden />
                              {s.label}: {formatMoney(p.values[s.key] ?? 0, currency)}
                            </span>
                          ))}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="mt-1 flex text-[11px] text-muted-foreground" aria-hidden>
              {points.map((p, i) => (
                <span key={p.bucket} className="min-w-0 flex-1 truncate text-center">
                  {i % labelEvery === 0 ? bucketLabel(p.bucket, grain) : ""}
                </span>
              ))}
            </div>
          </div>
        </div>
      )}
      {!empty && (
        <div>
          <button type="button" className="text-xs font-medium text-muted-foreground hover:text-foreground hover:underline print:hidden" aria-expanded={showTable} aria-controls={tableId} onClick={() => setShowTable((v) => !v)}>
            {showTable ? "Hide table" : "Show as table"}
          </button>
          <div id={tableId} hidden={!showTable} className="mt-2 max-h-72 overflow-auto rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{grain === "month" ? "Month" : grain === "week" ? "Week" : "Date"}</TableHead>
                  {series.map((s) => (
                    <TableHead key={s.key} className="text-right">
                      {s.label}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {points.map((p) => (
                  <TableRow key={p.bucket}>
                    <TableCell>{bucketLabel(p.bucket, grain, true)}</TableCell>
                    {series.map((s) => (
                      <TableCell key={s.key} className="text-right tabular-nums">
                        {formatMoney(p.values[s.key] ?? 0, currency)}
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </div>
      )}
    </div>
  );
}
