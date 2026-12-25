import { Suspense, type ReactNode } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { FileBarChart } from "lucide-react";
import { cn } from "cn";
import { EmptyState } from "@/components/empty-state";
import { Qty } from "@/components/inventory/parts";
import { PrintButton } from "@/components/inventory/print-button";
import { ExcelExportButton } from "@/components/list/export-button";
import { DateFilter, FilterSelect } from "@/components/list/list-controls";
import { ListSkeleton } from "@/components/page-parts";
import { StockStatusBadge } from "@/components/status-badge";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getBusinessContext } from "@/lib/business-context";
import { formatCalendarDate, formatCount, formatDateTime, formatMoney, formatUnitPrice } from "@/lib/format";
import {
  type ReportKind,
  type ReportParams,
  getBatchStockReport,
  getMovementReport,
  getProductStockReport,
  getValuationReport,
  parseReportParams,
} from "@/lib/inventory/queries";
import { MOVEMENT_LABEL } from "@/lib/inventory/rules";
import { getCategoryFilterOptions } from "@/lib/master-data/products";
import { getSupplierFilterOptions } from "@/lib/purchases/queries";
import { calendarDateIn } from "@/lib/time";

export const metadata: Metadata = { title: "Inventory reports" };

const REPORTS: { key: ReportKind; label: string; description: string }[] = [
  { key: "current", label: "Current stock", description: "Available quantity and value of every active product." },
  { key: "batches", label: "Batch-wise stock", description: "Every batch holding stock, with its supplier, purchase and buying price." },
  { key: "movements", label: "Stock movements", description: "Every stock increase and decrease in the chosen period." },
  { key: "low", label: "Low stock", description: "Active products at or below their reorder level." },
  { key: "out", label: "Out of stock", description: "Active products with nothing available." },
  { key: "valuation", label: "Stock valuation", description: "Stock value at buying cost (remaining quantity × batch buying price)." },
];

export default function InventoryReportsPage({ searchParams }: PageProps<"/inventory/reports">) {
  return (
    <Suspense fallback={<ListSkeleton />}>
      <Report searchParams={searchParams} />
    </Suspense>
  );
}

async function Report({ searchParams }: { searchParams: PageProps<"/inventory/reports">["searchParams"] }) {
  const raw = await searchParams;
  const business = await getBusinessContext();
  const today = calendarDateIn(business.timezone);
  const params = parseReportParams(raw, today);
  const [categories, suppliers] = await Promise.all([getCategoryFilterOptions(), getSupplierFilterOptions()]);
  const meta = REPORTS.find((r) => r.key === params.report)!;
  const usesCategory = params.report !== "movements";
  const usesSupplier = params.report === "batches" || params.report === "valuation";
  const filterText = [
    usesCategory && params.category ? `Category: ${categories.find((c) => c.id === params.category)?.name ?? "—"}` : null,
    usesSupplier && params.supplier ? `Supplier: ${suppliers.find((s) => s.id === params.supplier)?.name ?? "—"}` : null,
    params.report === "movements" ? `Period: ${formatCalendarDate(params.from)} – ${formatCalendarDate(params.to)}` : null,
    params.report === "movements" && params.type ? `Type: ${MOVEMENT_LABEL[params.type]}` : null,
  ].filter(Boolean);

  return (
    <div className="flex flex-col gap-5">
      <nav aria-label="Inventory reports" className="flex flex-wrap gap-2 print:hidden">
        {REPORTS.map((r) => (
          <Link
            key={r.key}
            href={`/inventory/reports?report=${r.key}`}
            aria-current={r.key === params.report ? "page" : undefined}
            className={cn("rounded-full border px-3 py-1 text-sm", r.key === params.report ? "border-foreground bg-foreground text-background" : "hover:bg-muted")}
          >
            {r.label}
          </Link>
        ))}
      </nav>

      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center print:hidden">
        {usesCategory && (
          <FilterSelect
            param="category"
            label="Filter by category"
            options={[{ value: "", label: "All categories" }, ...categories.map((c) => ({ value: c.id, label: c.isActive ? c.name : `${c.name} (inactive)` }))]}
          />
        )}
        {usesSupplier && (
          <FilterSelect
            param="supplier"
            label="Filter by supplier"
            options={[{ value: "", label: "All suppliers" }, ...suppliers.map((s) => ({ value: s.id, label: s.isActive ? s.name : `${s.name} (inactive)` }))]}
          />
        )}
        {params.report === "movements" && (
          <>
            <FilterSelect
              param="type"
              label="Filter by movement type"
              options={[
                { value: "", label: "All movement types" },
                ...(["GRN_RECEIPT", "GRN_REVERSAL", "ADJUSTMENT_IN", "ADJUSTMENT_OUT", "DELIVERY_OUT", "DELIVERY_REVERSAL"] as const).map((value) => ({ value, label: MOVEMENT_LABEL[value] })),
              ]}
            />
            <div className="flex items-center gap-2">
              <DateFilter param="from" label="Report from" max={today} />
              <span className="text-sm text-muted-foreground" aria-hidden>
                –
              </span>
              <DateFilter param="to" label="Report to" max={today} />
            </div>
          </>
        )}
        <div className="flex gap-2 sm:ml-auto">
          <ExcelExportButton scope="inventory" raw={raw} />
          <PrintButton />
        </div>
      </div>

      <Card className="print:border-0 print:shadow-none">
        <CardContent className="flex flex-col gap-5 print:px-0">
          <header className="flex flex-col gap-1 border-b pb-4" data-testid="report-header">
            <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{business.businessName ?? "Retail Distribution"} · Internal report, contains buying costs</p>
            <h2 className="text-lg font-semibold" data-testid="report-title">
              {meta.label}
            </h2>
            <p className="text-sm text-muted-foreground">{meta.description}</p>
            <p className="text-xs text-muted-foreground">
              Generated {formatDateTime(new Date().toISOString(), business.timezone)}
              {filterText.length > 0 && ` · ${filterText.join(" · ")}`}
            </p>
          </header>
          <ReportBody params={params} currency={business.currency} timezone={business.timezone} />
        </CardContent>
      </Card>
    </div>
  );
}

async function ReportBody({ params, currency, timezone }: { params: ReportParams; currency: string; timezone: string }) {
  const money = (value: string) => formatMoney(value, currency);
  switch (params.report) {
    case "current":
    case "low":
    case "out": {
      const { rows, totalValue } = await getProductStockReport(params);
      if (rows.length === 0) return <Empty text={params.report === "current" ? "No active products." : "No products in this report. Stock levels are healthy."} />;
      return (
        <Scroll>
          <Table data-testid="report-table">
            <TableHeader>
              <TableRow>
                <TableHead>Product</TableHead>
                <TableHead>Code</TableHead>
                <TableHead>Category</TableHead>
                <TableHead className="text-right">Available</TableHead>
                <TableHead className="text-right">Reorder level</TableHead>
                <TableHead className="text-right">Batches</TableHead>
                <TableHead className="text-right">Value (cost)</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.id} data-testid="report-row">
                  <TableCell>
                    {r.nameEn}
                    {r.nameSi && (
                      <span className="block text-xs text-muted-foreground" lang="si">
                        {r.nameSi}
                      </span>
                    )}
                  </TableCell>
                  <TableCell className="font-mono text-xs">{r.sku ?? "—"}</TableCell>
                  <TableCell>{r.category ?? "—"}</TableCell>
                  <TableCell className="text-right">
                    <Qty value={r.available} unit={r.unit} />
                  </TableCell>
                  <TableCell className="text-right">
                    <Qty value={r.reorderLevel} />
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{r.batches}</TableCell>
                  <TableCell className="text-right tabular-nums">{money(r.value)}</TableCell>
                  <TableCell>
                    <StockStatusBadge status={r.status} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
            <TableFooter>
              <TableRow>
                <TableCell colSpan={6}>
                  {formatCount(rows.length)} product{rows.length === 1 ? "" : "s"}
                </TableCell>
                <TableCell className="text-right font-semibold tabular-nums" data-testid="report-total">
                  {money(totalValue)}
                </TableCell>
                <TableCell />
              </TableRow>
            </TableFooter>
          </Table>
        </Scroll>
      );
    }

    case "batches": {
      const { rows, truncated, totalValue } = await getBatchStockReport(params);
      if (rows.length === 0) return <Empty text="No batches hold stock." />;
      return (
        <Scroll>
          {truncated && <p className="mb-2 text-sm text-muted-foreground">Showing the first 2,000 batches. Narrow the filters to see the rest.</p>}
          <Table data-testid="report-table">
            <TableHeader>
              <TableRow>
                <TableHead>Batch</TableHead>
                <TableHead>Product</TableHead>
                <TableHead>Supplier</TableHead>
                <TableHead>Purchase · GRN</TableHead>
                <TableHead>Received</TableHead>
                <TableHead className="text-right">Original</TableHead>
                <TableHead className="text-right">Remaining</TableHead>
                <TableHead className="text-right">Buying price</TableHead>
                <TableHead className="text-right">Shop retail</TableHead>
                <TableHead className="text-right">Value (cost)</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((b) => (
                <TableRow key={b.id} data-testid="report-row">
                  <TableCell className="font-mono text-xs">{b.number}</TableCell>
                  <TableCell>{b.product.nameEn}</TableCell>
                  <TableCell>{b.supplier.name}</TableCell>
                  <TableCell className="text-xs">
                    {b.purchase.number}
                    <span className="block text-muted-foreground">{b.grns.map((g) => g.number).join(", ") || "—"}</span>
                  </TableCell>
                  <TableCell className="text-xs whitespace-nowrap">{b.receivedAt ? formatDateTime(b.receivedAt, timezone) : "—"}</TableCell>
                  <TableCell className="text-right">
                    <Qty value={b.initial} />
                  </TableCell>
                  <TableCell className="text-right">
                    <Qty value={b.remaining} unit={b.product.unit} />
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{formatUnitPrice(b.unitCost)}</TableCell>
                  <TableCell className="text-right tabular-nums">{b.retailPrice ? formatUnitPrice(b.retailPrice) : "—"}</TableCell>
                  <TableCell className="text-right tabular-nums">{money(b.value)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
            <TableFooter>
              <TableRow>
                <TableCell colSpan={9}>
                  {formatCount(rows.length)} batch{rows.length === 1 ? "" : "es"}
                </TableCell>
                <TableCell className="text-right font-semibold tabular-nums" data-testid="report-total">
                  {money(totalValue)}
                </TableCell>
              </TableRow>
            </TableFooter>
          </Table>
        </Scroll>
      );
    }

    case "movements": {
      const { rows, truncated, totals } = await getMovementReport(params);
      if (rows.length === 0) return <Empty text="No stock movements in this period." />;
      return (
        <div className="flex flex-col gap-5">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" data-testid="movement-totals">
            {[...totals.entries()].map(([kind, t]) => (
              <div key={kind} className="rounded-lg border px-3 py-2 text-sm" data-testid={`movement-total-${kind}`}>
                <p className="text-muted-foreground">{MOVEMENT_LABEL[kind as keyof typeof MOVEMENT_LABEL]}</p>
                <p className="font-semibold">
                  <Qty value={t.quantity} signed /> <span className="text-xs font-normal text-muted-foreground">in {formatCount(t.count)} movement{t.count === 1 ? "" : "s"}</span>
                </p>
              </div>
            ))}
          </div>
          <Scroll>
            {truncated && <p className="mb-2 text-sm text-muted-foreground">Showing the first 2,000 movements. Narrow the period to see the rest.</p>}
            <Table data-testid="report-table">
              <TableHeader>
                <TableRow>
                  <TableHead>Date</TableHead>
                  <TableHead>Movement</TableHead>
                  <TableHead>Reference</TableHead>
                  <TableHead>Product</TableHead>
                  <TableHead>Batch</TableHead>
                  <TableHead className="text-right">Before</TableHead>
                  <TableHead className="text-right">Change</TableHead>
                  <TableHead className="text-right">After</TableHead>
                  <TableHead>By</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((m) => (
                  <TableRow key={m.id} data-testid="report-row">
                    <TableCell className="whitespace-nowrap">{formatCalendarDate(m.day)}</TableCell>
                    <TableCell>{MOVEMENT_LABEL[m.kind]}</TableCell>
                    <TableCell className="text-xs">{m.reference?.label ?? "—"}</TableCell>
                    <TableCell>{m.product.nameEn}</TableCell>
                    <TableCell className="font-mono text-xs">{m.batch.number}</TableCell>
                    <TableCell className="text-right">
                      <Qty value={m.before} />
                    </TableCell>
                    <TableCell className="text-right font-medium">
                      <Qty value={m.change} signed unit={m.product.unit} />
                    </TableCell>
                    <TableCell className="text-right">
                      <Qty value={m.after} />
                    </TableCell>
                    <TableCell className="text-xs">{m.by}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Scroll>
        </div>
      );
    }

    case "valuation": {
      const { byProduct, byCategory, bySupplier, total } = await getValuationReport(params);
      if (byProduct.length === 0) return <Empty text="No stock to value." />;
      return (
        <div className="flex flex-col gap-6">
          <p className="text-sm">
            Total stock value at buying cost:{" "}
            <span className="text-lg font-semibold" data-testid="valuation-total">
              {money(total)}
            </span>
          </p>
          <Scroll>
            <Table data-testid="report-table">
              <TableHeader>
                <TableRow>
                  <TableHead>Product</TableHead>
                  <TableHead>Code</TableHead>
                  <TableHead className="text-right">Quantity</TableHead>
                  <TableHead className="text-right">Batches</TableHead>
                  <TableHead className="text-right">Value (cost)</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {byProduct.map((p) => (
                  <TableRow key={p.id} data-testid="report-row">
                    <TableCell>{p.label}</TableCell>
                    <TableCell className="font-mono text-xs">{p.sku ?? "—"}</TableCell>
                    <TableCell className="text-right">
                      <Qty value={p.quantity} unit={p.unit ?? undefined} />
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{p.batches}</TableCell>
                    <TableCell className="text-right tabular-nums">{money(p.value)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
              <TableFooter>
                <TableRow>
                  <TableCell colSpan={4}>Total</TableCell>
                  <TableCell className="text-right font-semibold tabular-nums" data-testid="report-total">
                    {money(total)}
                  </TableCell>
                </TableRow>
              </TableFooter>
            </Table>
          </Scroll>
          <div className="grid gap-6 lg:grid-cols-2">
            <SummaryTable title="By category" rows={byCategory} money={money} testId="valuation-by-category" />
            <SummaryTable title="By supplier" rows={bySupplier} money={money} testId="valuation-by-supplier" />
          </div>
        </div>
      );
    }
  }
}

function SummaryTable({ title, rows, money, testId }: { title: string; rows: { label: string; value: string; batches: number }[]; money: (v: string) => string; testId: string }) {
  return (
    <section className="flex flex-col gap-2" data-testid={testId}>
      <h3 className="text-sm font-semibold">{title}</h3>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{title.replace("By ", "").replace(/^./, (c) => c.toUpperCase())}</TableHead>
            <TableHead className="text-right">Batches</TableHead>
            <TableHead className="text-right">Value (cost)</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r) => (
            <TableRow key={r.label}>
              <TableCell>{r.label}</TableCell>
              <TableCell className="text-right tabular-nums">{r.batches}</TableCell>
              <TableCell className="text-right tabular-nums">{money(r.value)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </section>
  );
}

function Scroll({ children }: { children: ReactNode }) {
  return <div className="-mx-6 overflow-x-auto px-6 print:mx-0 print:overflow-visible print:px-0">{children}</div>;
}

function Empty({ text }: { text: string }) {
  return <EmptyState icon={FileBarChart} title="Nothing to report" description={text} compact />;
}
