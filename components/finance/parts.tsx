import Link from "next/link";
import { ChevronRight, Search } from "lucide-react";
import { cn } from "cn";
import { EmptyState } from "@/components/empty-state";
import type { Cell, ReportTable } from "@/lib/finance/reports";
import { formatCalendarDate, formatMoney, formatMonthKey, formatQuantity, formatUnitPrice } from "@/lib/format";

export function Money({ value, currency, className, testId }: { value: string; currency: string; className?: string; testId?: string }) {
  return (
    <span className={cn("tabular-nums", Number(value) < 0 && "text-destructive", className)} data-testid={testId}>
      {formatMoney(value, currency)}
    </span>
  );
}

export function cellText(cell: Cell, currency: string): string {
  switch (cell.kind) {
    case "money":
      return formatMoney(cell.text, currency);
    case "signed":
      return `${cell.text.startsWith("-") ? "−" : "+"}${formatMoney(cell.text.replace("-", ""), currency)}`;
    case "date":
      return formatCalendarDate(cell.text);
    case "month":
      return formatMonthKey(cell.text, "long");
    case "qty":
      return formatQuantity(cell.text);
    case "price":
      return formatUnitPrice(cell.text);
    default:
      return cell.text;
  }
}

/**
 * Renders a finance report: an optional table, totals row, summary lines and a
 * note. The "document" variant is the A4 business-report look (navy header,
 * zebra rows, a summary / notes table); the test ids are the same in both.
 */
export function ReportView({ report, currency, variant = "plain", notes = [] }: { report: ReportTable; currency: string; variant?: "plain" | "document"; notes?: { label: string; value: string }[] }) {
  const doc = variant === "document";
  const tone = (cell?: Cell) => cn(cell?.tone === "muted" && "text-neutral-400 line-through", cell?.tone === "strong" && "font-semibold", cell?.tone === "negative" && "font-semibold text-red-700");
  const pad = doc ? "px-2 py-1.5" : "py-1.5 pr-3";
  const hasSummary = (report.summary?.length ?? 0) > 0;
  return (
    <div className="flex flex-col gap-4">
      {report.columns.length > 0 &&
        (report.rows.length === 0 ? (
          <p className="py-6 text-center text-neutral-500">{report.empty}</p>
        ) : (
          <div className="overflow-x-auto print:overflow-visible">
            <table className={cn("w-full min-w-[40rem] border-collapse print:min-w-0", doc ? "text-[12px]" : "text-[13px]")} data-testid="report-table">
              <thead className={doc ? "print:table-header-group" : undefined}>
                <tr className={doc ? "bg-[#1f3864] text-left text-[11px] text-white" : "border-b-2 border-neutral-900 text-left text-xs text-neutral-600"}>
                  {report.columns.map((col) => (
                    <th key={col.key} className={cn(doc ? "px-2 py-2 font-semibold" : "py-2 pr-3 font-medium", "whitespace-nowrap", col.align === "right" && "text-right")}>
                      {col.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {report.rows.map((row, i) => (
                  <tr key={i} className={cn("border-b align-top break-inside-avoid", doc ? "border-[#d8dee9] even:bg-[#f3f6fb]" : "border-neutral-200")} data-testid="report-row">
                    {report.columns.map((col) => {
                      const cell = row[col.key];
                      const text = cell ? cellText(cell, currency) : "";
                      return (
                        <td key={col.key} className={cn(pad, col.align === "right" && "text-right tabular-nums whitespace-nowrap", tone(cell))}>
                          {cell?.href ? (
                            <Link href={cell.href} className="hover:underline print:no-underline">
                              {text}
                            </Link>
                          ) : (
                            text
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
              {report.totals && (
                <tfoot className={doc ? "print:table-row-group" : undefined}>
                  <tr className={cn("border-t-2 font-medium", doc ? "border-[#1f3864] bg-[#dfe7f3] font-semibold" : "border-neutral-900 bg-neutral-50")} data-testid="report-total">
                    {report.columns.map((col) => {
                      const cell = report.totals![col.key];
                      return (
                        <td key={col.key} className={cn(doc ? "px-2 py-2" : "py-2 pr-3", col.align === "right" && "text-right tabular-nums whitespace-nowrap", tone(cell))} data-testid={cell ? `report-total-${col.key}` : undefined}>
                          {cell ? cellText(cell, currency) : ""}
                        </td>
                      );
                    })}
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        ))}
      {doc ? (
        (hasSummary || notes.length > 0 || report.note) && (
          <section className="break-inside-avoid">
            <h3 className="mt-3 mb-2 border-b border-neutral-300 pb-1 text-[12px] font-bold tracking-wider text-[#1f3864] uppercase">Additional summary / notes</h3>
            <table className="w-full max-w-2xl border-collapse text-[12px]">
              <thead>
                <tr className="bg-[#1f3864] text-left text-[11px] text-white">
                  <th className="px-2 py-1.5 font-semibold">Summary / breakdown</th>
                  <th className="px-2 py-1.5 text-right font-semibold">Amount / details</th>
                </tr>
              </thead>
              {hasSummary && (
                <tbody data-testid="report-summary">
                  {report.summary!.map((line) => (
                    <tr key={line.label} className={cn("border-b border-[#d8dee9] even:bg-[#f3f6fb]", line.strong && "font-semibold")} data-testid="report-summary-line">
                      <td className={cn("px-2 py-1.5", line.indent && "pl-6 text-neutral-600")}>{line.label.trim()}</td>
                      <td className={cn("px-2 py-1.5 text-right tabular-nums", (line.negative || Number(line.value) < 0) && line.strong && "text-red-700")}>{formatMoney(line.value, currency)}</td>
                    </tr>
                  ))}
                </tbody>
              )}
              <tbody>
                {notes.map((n) => (
                  <tr key={n.label} className="border-b border-[#d8dee9]">
                    <td className="px-2 py-1.5">{n.label}</td>
                    <td className="px-2 py-1.5 text-right">{n.value}</td>
                  </tr>
                ))}
                {report.note && (
                  <tr className="border-b border-[#d8dee9]">
                    <td className="px-2 py-1.5">Note</td>
                    <td className="px-2 py-1.5 text-right text-neutral-600">{report.note}</td>
                  </tr>
                )}
              </tbody>
            </table>
          </section>
        )
      ) : (
        <>
          {hasSummary && (
            <dl className="grid max-w-lg grid-cols-[1fr_auto] gap-x-8 gap-y-1.5 text-sm" data-testid="report-summary">
              {report.summary!.map((line) => (
                <div key={line.label} className={cn("contents", line.strong && "font-semibold")} data-testid="report-summary-line">
                  <dt className={cn(line.indent ? "pl-4 text-neutral-600" : "", line.strong && "border-t border-neutral-300 pt-1.5")}>{line.label.trim()}</dt>
                  <dd className={cn("text-right tabular-nums", line.strong && "border-t border-neutral-300 pt-1.5", (line.negative || Number(line.value) < 0) && line.strong && "text-red-700")}>
                    {formatMoney(line.value, currency)}
                  </dd>
                </div>
              ))}
            </dl>
          )}
          {report.note && <p className="text-xs text-neutral-500">{report.note}</p>}
        </>
      )}
    </div>
  );
}

/** Pick a shop or supplier (search + list), used before a payment or adjustment form. */
export function PartyChooser({
  title,
  description,
  query,
  action,
  rows,
  hrefFor,
  emptyText,
  currency,
}: {
  title: string;
  description: string;
  query: string;
  action: string;
  rows: { id: string; name: string; detail: string; outstanding: string }[];
  hrefFor: (id: string) => string;
  emptyText: string;
  currency: string;
}) {
  return (
    <div className="flex flex-col gap-4 rounded-xl border bg-card p-4">
      <div>
        <h2 className="text-sm font-semibold">{title}</h2>
        <p className="text-sm text-muted-foreground">{description}</p>
      </div>
      <form action={action} className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <label htmlFor="party-q" className="sr-only">
          Search
        </label>
        <input
          id="party-q"
          name="q"
          defaultValue={query}
          placeholder="Search by name"
          className="h-10 w-full rounded-lg border bg-background pr-3 pl-8 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        />
      </form>
      {rows.length === 0 ? (
        <EmptyState icon={Search} title="Nothing to choose" description={emptyText} compact />
      ) : (
        <ul className="divide-y rounded-lg border" data-testid="party-choices">
          {rows.map((r) => (
            <li key={r.id}>
              <Link href={hrefFor(r.id)} className="flex items-center justify-between gap-3 px-3 py-2.5 hover:bg-muted/50" data-testid="party-choice">
                <span className="flex min-w-0 flex-col">
                  <span className="truncate font-medium">{r.name}</span>
                  <span className="truncate text-xs text-muted-foreground">{r.detail}</span>
                </span>
                <span className="flex shrink-0 items-center gap-2 text-sm font-medium tabular-nums">
                  {formatMoney(r.outstanding, currency)}
                  <ChevronRight className="size-4 text-muted-foreground" aria-hidden />
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
