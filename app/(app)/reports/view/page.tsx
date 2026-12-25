import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { cn } from "cn";
import { ReportView, cellText } from "@/components/finance/parts";
import { PrintButton } from "@/components/inventory/print-button";
import { ReportExportButtons } from "@/components/list/export-button";
import { Pagination } from "@/components/list/list-parts";
import { ListSkeleton, PageIntro } from "@/components/page-parts";
import { PeriodPicker, ReportFilterBar, ReportSelect } from "@/components/reports/report-controls";
import { DocumentPageStyle, DocumentTitle, LetterheadBlock, MetaGrid, ScreenFooter, SectionHeading, SignatureBlock, SummaryCards } from "@/components/reports/report-document";
import { verifySession } from "@/lib/auth/dal";
import { getBusinessContext, getLetterhead } from "@/lib/business-context";
import { formatCalendarDate, formatDateTime } from "@/lib/format";
import { type RawSearchParams, listHref } from "@/lib/list-params";
import { REPORT_CATEGORIES } from "@/lib/reports/catalog";
import { documentCards, prefersLandscape } from "@/lib/reports/document";
import { FILTER_FIELDS, describeFilters } from "@/lib/reports/filter-fields";
import { parseReportFilters } from "@/lib/reports/filters";
import { periodQuery } from "@/lib/reports/links";
import { getEntityOptions } from "@/lib/reports/options";
import { runReport } from "@/lib/reports/run";
import { calendarDateIn } from "@/lib/time";

export const metadata: Metadata = { title: "Report" };

const PAGE_SIZE = 50;

export default function ReportViewerPage({ searchParams }: PageProps<"/reports/view">) {
  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-5">
      <div className="print:hidden">
        <PageIntro back={{ href: "/reports", label: "Reports & analytics" }} />
      </div>
      <Suspense fallback={<ListSkeleton />}>
        <Viewer searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Viewer({ searchParams }: { searchParams: PageProps<"/reports/view">["searchParams"] }) {
  const raw: RawSearchParams = await searchParams;
  const [{ user }, { currency, timezone }, letterhead] = await Promise.all([verifySession(), getBusinessContext(), getLetterhead()]);
  const today = calendarDateIn(timezone);
  const f = parseReportFilters(raw, today);
  const def = f.def;
  const [result, options] = await Promise.all([runReport(f), getEntityOptions(def.filters, def.category)]);
  const filterLines = describeFilters(f, options, formatCalendarDate);
  const [periodLine, ...otherFilters] = filterLines;
  const fields = def.filters.filter((k) => k !== "period").map((k) => ({ param: FILTER_FIELDS[k].param, label: FILTER_FIELDS[k].label, options: FILTER_FIELDS[k].options(options, def.category) }));
  const keepPeriod = def.filters.includes("period") ? periodQuery(f.period) : "";

  const showAll = raw.all === "1";
  const table = "table" in result ? result.table : null;
  const pageCount = table ? Math.max(1, Math.ceil(table.rows.length / PAGE_SIZE)) : 1;
  const page = Math.min(f.page, pageCount);
  const cards = table ? documentCards(table, table.rows.length, (cell) => cellText(cell, currency)) : [];
  const shown = table && !showAll && pageCount > 1 ? { ...table, rows: table.rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE) } : table;

  return (
    <div className="flex flex-col gap-5 lg:flex-row lg:items-start">
      <nav aria-label="Reports" className="hidden w-60 shrink-0 flex-col gap-4 text-sm lg:flex print:hidden" data-testid="report-menu">
        {REPORT_CATEGORIES.map((c) => (
          <div key={c.key} className="flex flex-col gap-0.5">
            <p className="px-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">{c.label}</p>
            {c.reports.map((r) => (
              <Link
                key={r.kind}
                href={`/reports/view?report=${r.kind}${keepPeriod && r.filters.includes("period") ? `&${keepPeriod}` : ""}`}
                aria-current={r.kind === def.kind ? "page" : undefined}
                className={cn("rounded-md px-2 py-1", r.kind === def.kind ? "bg-muted font-medium" : "text-muted-foreground hover:bg-muted/60 hover:text-foreground")}
              >
                {r.label}
              </Link>
            ))}
          </div>
        ))}
      </nav>

      <div className="flex min-w-0 flex-1 flex-col gap-4">
        <div className="lg:hidden print:hidden">
          <ReportSelect current={def.kind} groups={REPORT_CATEGORIES.map((c) => ({ label: c.label, reports: c.reports.map((r) => ({ kind: r.kind, label: r.label })) }))} />
        </div>
        {def.filters.includes("period") && <PeriodPicker period={f.period} today={today} />}
        <div className="flex flex-wrap items-start gap-2">
          <ReportFilterBar fields={fields} />
          {table && (
            <span className="ml-auto flex flex-wrap gap-2 print:hidden">
              <ReportExportButtons raw={raw} />
              <PrintButton />
            </span>
          )}
        </div>

        {!table ? (
          <p className="rounded-xl border border-dashed px-4 py-8 text-center text-sm text-muted-foreground" data-testid="report-needs">
            {"needs" in result && result.needs === "shop" ? "Choose a shop to see its account statement." : "Choose a supplier to see its account statement."}
          </p>
        ) : (
          <article className="paper rounded-xl border bg-white p-5 text-[13px] text-neutral-900 sm:p-8 print:rounded-none print:border-0 print:p-0 print:[-webkit-print-color-adjust:exact] print:[print-color-adjust:exact]" data-testid="finance-report">
            <DocumentPageStyle landscape={prefersLandscape(table)} />
            <LetterheadBlock letterhead={letterhead} />
            <DocumentTitle title={def.label} subtitle={def.description} badge={def.internal ? "Internal report: shows costs and profit" : undefined} testId="report-title" />
            <MetaGrid
              items={[
                { label: periodLine.startsWith("Period") ? "Report period" : "Position", value: periodLine.replace(/^(Period|Position): /, "") },
                { label: "Generated", value: formatDateTime(new Date().toISOString(), timezone) },
                { label: "Prepared by", value: user.name },
                { label: "Amounts in", value: currency === "LKR" ? "Rs. (Sri Lankan rupees)" : currency },
                {
                  label: "Filters",
                  wide: true,
                  value: (
                    <ul className="flex flex-wrap gap-x-4 gap-y-0.5" data-testid="report-filter-lines">
                      {(otherFilters.length > 0 ? otherFilters : ["None (all records)"]).map((line) => (
                        <li key={line}>{line}</li>
                      ))}
                    </ul>
                  ),
                },
              ]}
            />
            {table.truncated && (
              <p className="mt-3 rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-900" data-testid="report-truncated">
                Only the first {table.rows.length.toLocaleString("en-LK")} rows are included, so this report is incomplete. Narrow the period or filters to see every record.
              </p>
            )}
            {cards.length > 0 && (
              <>
                <SectionHeading>Report summary</SectionHeading>
                <SummaryCards cards={cards} />
              </>
            )}
            {table.columns.length > 0 && <SectionHeading>Detailed records</SectionHeading>}
            <ReportView
              report={shown!}
              currency={currency}
              variant="document"
              notes={[
                { label: "Records in this report", value: table.rows.length.toLocaleString("en-LK") },
                ...(shown !== table ? [{ label: "Shown on this page", value: `Rows ${((page - 1) * PAGE_SIZE + 1).toLocaleString("en-LK")}–${Math.min(page * PAGE_SIZE, table.rows.length).toLocaleString("en-LK")} (totals cover all rows)` }] : []),
              ]}
            />
            <SignatureBlock preparedBy={user.name} />
            <ScreenFooter />
          </article>
        )}

        {table && pageCount > 1 && (
          <div className="flex flex-col gap-2 rounded-xl border print:hidden">
            {showAll ? (
              <p className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm text-muted-foreground">
                All {table.rows.length} rows are shown (ready to print).
                <Link href={listHref("/reports/view", raw, { all: null })} className="font-medium text-foreground hover:underline">
                  Show pages
                </Link>
              </p>
            ) : (
              <>
                <Pagination pathname="/reports/view" searchParams={raw} page={page} pageCount={pageCount} total={table.rows.length} pageSize={PAGE_SIZE} noun="rows" />
                <p className="px-4 pb-3 text-xs text-muted-foreground">
                  Totals cover all rows. Print prints this page;{" "}
                  <Link href={listHref("/reports/view", raw, { all: "1" })} className="font-medium text-foreground hover:underline" data-testid="report-show-all">
                    show all rows
                  </Link>{" "}
                  to print or save the whole report as PDF.
                </p>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
