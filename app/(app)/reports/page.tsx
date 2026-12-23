import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { cn } from "cn";
import { ReportView } from "@/components/finance/parts";
import { StatementView } from "@/components/finance/statement-view";
import { PrintButton } from "@/components/inventory/print-button";
import { ExcelExportButton } from "@/components/list/export-button";
import { DateFilter, FilterSelect } from "@/components/list/list-controls";
import { ListSkeleton, PageIntro } from "@/components/page-parts";
import { getBusinessContext } from "@/lib/business-context";
import { listShopFilterOptions } from "@/lib/deliveries/queries";
import { listExpenseCategories, periodOf } from "@/lib/finance/queries";
import { FINANCE_REPORTS, getFinanceReport, parseFinanceReportParams } from "@/lib/finance/reports";
import { ADJUSTMENT_TYPE_LABEL, PAYMENT_METHOD_LABEL } from "@/lib/finance/rules";
import { METHODS } from "@/lib/finance/validation";
import { formatCalendarDate, formatDateTime } from "@/lib/format";
import { type RawSearchParams, listHref } from "@/lib/list-params";
import { getSupplierFilterOptions } from "@/lib/purchases/queries";

export const metadata: Metadata = { title: "Reports" };

export default function ReportsPage({ searchParams }: PageProps<"/reports">) {
  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-5">
      <PageIntro
        description="Financial reports from the records, for any period. Internal: they show costs and profit."
        actions={
          <Link href="/inventory/reports" className="text-sm font-medium text-muted-foreground hover:text-foreground hover:underline">
            Stock reports →
          </Link>
        }
      />
      <Suspense fallback={<ListSkeleton />}>
        <Report searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

const SHOP_REPORTS = ["receivables", "statement", "shop-payments", "adjustments", "gross-profit"];
const SUPPLIER_REPORTS = ["payables", "supplier-payments"];
const METHOD_REPORTS = ["shop-payments", "supplier-payments", "expenses", "cashbook"];
const PERIOD_REPORTS = ["statement", "shop-payments", "adjustments", "supplier-payments", "expenses", "cashbook", "sales-collections", "purchases-payments", "gross-profit", "profit-loss"];

async function Report({ searchParams }: { searchParams: PageProps<"/reports">["searchParams"] }) {
  const raw: RawSearchParams = await searchParams;
  const period = await periodOf(raw);
  const params = parseFinanceReportParams(raw, period);
  const [result, shops, suppliers, categories, { currency, timezone, businessName }] = await Promise.all([
    getFinanceReport(params),
    listShopFilterOptions(),
    getSupplierFilterOptions(),
    listExpenseCategories(),
    getBusinessContext(),
  ]);
  const usesPeriod = PERIOD_REPORTS.includes(params.report);
  return (
    <>
      <nav aria-label="Financial reports" className="flex flex-wrap gap-2 print:hidden" data-testid="report-picker">
        {FINANCE_REPORTS.map((r) => (
          <Link
            key={r.kind}
            href={listHref("/reports", raw, { report: r.kind })}
            aria-current={r.kind === params.report ? "page" : undefined}
            className={cn("rounded-full border px-3 py-1.5 text-sm", r.kind === params.report ? "border-foreground bg-foreground text-background" : "hover:bg-muted")}
          >
            {r.label}
          </Link>
        ))}
      </nav>
      <div className="flex flex-wrap items-center gap-2 print:hidden">
        {usesPeriod && (
          <div className="flex items-center gap-2">
            <DateFilter param="from" label="From" max={period.today} />
            <span className="text-sm text-muted-foreground" aria-hidden>
              –
            </span>
            <DateFilter param="to" label="To" max={period.today} />
          </div>
        )}
        {SHOP_REPORTS.includes(params.report) && (
          <FilterSelect param="shop" label="Filter by shop" options={[{ value: "", label: params.report === "statement" ? "Choose a shop" : "All shops" }, ...shops.map((s) => ({ value: s.id, label: s.name }))]} />
        )}
        {SUPPLIER_REPORTS.includes(params.report) && <FilterSelect param="supplier" label="Filter by supplier" options={[{ value: "", label: "All suppliers" }, ...suppliers.map((s) => ({ value: s.id, label: s.name }))]} />}
        {METHOD_REPORTS.includes(params.report) && <FilterSelect param="method" label="Filter by method" options={[{ value: "", label: "Any method" }, ...METHODS.map((m) => ({ value: m, label: PAYMENT_METHOD_LABEL[m] }))]} />}
        {params.report === "adjustments" && (
          <FilterSelect param="type" label="Filter by adjustment type" options={[{ value: "", label: "All types" }, ...(["DISCOUNT", "BAD_DEBT_WRITE_OFF", "CORRECTION", "OTHER", "REVERSAL"] as const).map((t) => ({ value: t, label: ADJUSTMENT_TYPE_LABEL[t] }))]} />
        )}
        {params.report === "expenses" && <FilterSelect param="category" label="Filter by category" options={[{ value: "", label: "All categories" }, ...categories.map((c) => ({ value: c.id, label: c.name }))]} />}
        {params.report === "gross-profit" && (
          <FilterSelect
            param="group"
            label="Group by"
            options={[
              { value: "", label: "By product" },
              { value: "shop", label: "By shop" },
            ]}
          />
        )}
        <span className="ml-auto flex gap-2">
          {!("needsShop" in result) && <ExcelExportButton scope="finance" raw={raw} />}
          <PrintButton />
        </span>
      </div>

      {"needsShop" in result ? (
        <p className="rounded-xl border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">Choose a shop to see its account statement.</p>
      ) : "statement" in result ? (
        <StatementView st={result.statement} today={period.today} />
      ) : (
        <article className="rounded-xl border bg-white p-5 text-[13px] text-neutral-900 sm:p-8 print:rounded-none print:border-0 print:p-0" data-testid="finance-report">
          <style>{"@page { size: A4 landscape; margin: 10mm; }"}</style>
          <header className="mb-4 flex flex-col gap-1 border-b border-neutral-300 pb-3">
            <p className="text-xs tracking-wide text-neutral-500 uppercase">{businessName ?? "Retail Distribution"} · internal report</p>
            <h2 className="text-lg font-semibold" data-testid="report-title">
              {result.title}
            </h2>
            <p className="text-neutral-600">{result.description}</p>
            <p className="text-xs text-neutral-500">
              {usesPeriod ? `${formatCalendarDate(params.from)} – ${formatCalendarDate(params.to)} · ` : "As of now · "}generated {formatDateTime(new Date().toISOString(), timezone)}
            </p>
          </header>
          <ReportView report={result} currency={currency} />
        </article>
      )}
    </>
  );
}
