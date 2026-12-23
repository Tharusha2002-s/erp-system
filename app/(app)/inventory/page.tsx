import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { AlertTriangle, ArrowRight, Boxes, CheckCircle2, ChevronRight, Coins, Layers, Package, PackageX, SlidersHorizontal, TriangleAlert } from "lucide-react";
import { EmptyState } from "@/components/empty-state";
import { MovementTable, ProductLabel, Qty, StatTile } from "@/components/inventory/parts";
import { ClearFilters, FilterSelect, SearchInput, SortSelect } from "@/components/list/list-controls";
import { ListCard, ListEmpty, Pagination } from "@/components/list/list-parts";
import { ListSkeleton, PageIntro } from "@/components/page-parts";
import { ActiveBadge, StockStatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getBusinessContext } from "@/lib/business-context";
import { formatCount, formatMoney } from "@/lib/format";
import { getInventorySummary, getRecentMovements, listProductStock, parseProductStockParams } from "@/lib/inventory/queries";
import { PAGE_SIZE } from "@/lib/list-params";
import { getCategoryFilterOptions } from "@/lib/master-data/products";

export const metadata: Metadata = { title: "Inventory" };

export default function InventoryPage({ searchParams }: PageProps<"/inventory">) {
  return (
    <>
      <PageIntro
        description="Stock held in batches, received through confirmed GRNs. Values are at buying cost and are for the owner only."
        actions={
          <Button asChild className="h-9 px-4">
            <Link href="/inventory/adjustments/new">
              <SlidersHorizontal aria-hidden />
              Adjust stock
            </Link>
          </Button>
        }
      />
      <Suspense fallback={<TilesSkeleton />}>
        <Summary />
      </Suspense>
      <div className="grid items-start gap-6 lg:grid-cols-2">
        <Suspense fallback={<Skeleton className="h-72 rounded-xl" />}>
          <AlertsCard />
        </Suspense>
        <Suspense fallback={<Skeleton className="h-72 rounded-xl" />}>
          <RecentMovementsCard />
        </Suspense>
      </div>
      <Suspense fallback={<ListSkeleton />}>
        <ProductStockList searchParams={searchParams} />
      </Suspense>
    </>
  );
}

function TilesSkeleton() {
  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3" aria-busy="true" aria-label="Loading inventory summary">
      {Array.from({ length: 6 }, (_, i) => (
        <Skeleton key={i} className="h-28 rounded-xl" />
      ))}
    </div>
  );
}

async function Summary() {
  const [s, { currency }] = await Promise.all([getInventorySummary(), getBusinessContext()]);
  const totalBatches = s.batchesInStock + s.depletedBatches;
  return (
    <section aria-label="Inventory summary" className="flex flex-col gap-3">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        <StatTile testId="inv-products" label="Active products" value={formatCount(s.activeProducts)} detail="Products available for purchase and delivery" icon={Package} />
        <StatTile
          testId="inv-quantity"
          label="Stock on hand"
          value={<Qty value={s.available} />}
          detail="Total remaining quantity in received batches (all units together)"
          icon={Boxes}
        />
        <StatTile testId="inv-value" label="Stock value" value={formatMoney(s.value, currency)} detail="Remaining quantity × batch buying price" icon={Coins} href="/inventory/reports?report=valuation" />
        <StatTile
          testId="inv-batches"
          label="Batches in stock"
          value={formatCount(s.batchesInStock)}
          detail={`${formatCount(s.depletedBatches)} depleted · ${formatCount(s.pendingBatches)} awaiting receipt`}
          icon={Layers}
          href="/inventory/batches?state=in_stock"
        />
        <StatTile testId="inv-low" label="Low stock" value={formatCount(s.lowStock)} detail="At or below the reorder level" icon={TriangleAlert} href="/inventory/low-stock?stock=low" />
        <StatTile testId="inv-out" label="Out of stock" value={formatCount(s.outOfStock)} detail="Active products with nothing available" icon={PackageX} href="/inventory/low-stock?stock=out" />
      </div>
      {totalBatches > 0 &&
        (s.unreconciled === 0 ? (
          <p className="flex items-center gap-2 text-xs text-muted-foreground" data-testid="ledger-check">
            <CheckCircle2 className="size-3.5 text-status-good" aria-hidden />
            Stock ledger check: every batch&apos;s remaining quantity matches its movement history.
          </p>
        ) : (
          <p className="flex items-center gap-2 text-sm" role="alert" data-testid="ledger-check">
            <AlertTriangle className="size-4 text-status-critical" aria-hidden />
            Stock ledger check: {s.unreconciled} batch{s.unreconciled === 1 ? "" : "es"} don&apos;t match their movement history. Check recent changes before relying on these
            figures.
          </p>
        ))}
    </section>
  );
}

async function AlertsCard() {
  const { rows, total } = await listProductStock({ q: "", category: "", stock: "alerts", status: "active", sort: "urgency", dir: "asc", page: 1 });
  const shown = rows.slice(0, 6);
  return (
    <Card data-testid="stock-alerts">
      <CardHeader>
        <CardTitle>
          <h2>Stock alerts</h2>
        </CardTitle>
        <CardDescription>Active products that are out of stock or at/below their reorder level.</CardDescription>
        {total > 0 && (
          <CardAction>
            <Link href="/inventory/low-stock" className="inline-flex items-center gap-1 text-sm font-medium hover:underline">
              All {formatCount(total)}
              <ArrowRight className="size-4" aria-hidden />
            </Link>
          </CardAction>
        )}
      </CardHeader>
      <CardContent className="px-0">
        {shown.length === 0 ? (
          <EmptyState icon={CheckCircle2} title="No stock alerts" description="Every active product is above its reorder level." compact />
        ) : (
          <ul className="divide-y">
            {shown.map((row) => (
              <li key={row.id} className="flex items-center justify-between gap-3 px-6 py-2.5" data-testid="stock-alert">
                <ProductLabel product={row} href={`/inventory/products/${row.id}`} />
                <div className="flex shrink-0 flex-col items-end gap-1 text-sm">
                  <span>
                    <Qty value={row.available} unit={row.unit} className="font-medium" />
                    <span className="text-xs text-muted-foreground">
                      {" "}
                      / reorder at <Qty value={row.reorderLevel} />
                    </span>
                  </span>
                  <StockStatusBadge status={row.status} />
                </div>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

async function RecentMovementsCard() {
  const [rows, { timezone }] = await Promise.all([getRecentMovements({}, 6), getBusinessContext()]);
  return (
    <Card data-testid="recent-movements">
      <CardHeader>
        <CardTitle>
          <h2>Recent stock movements</h2>
        </CardTitle>
        <CardDescription>Every receipt, adjustment and delivery is recorded per batch.</CardDescription>
        {rows.length > 0 && (
          <CardAction>
            <Link href="/inventory/movements" className="inline-flex items-center gap-1 text-sm font-medium hover:underline">
              History
              <ArrowRight className="size-4" aria-hidden />
            </Link>
          </CardAction>
        )}
      </CardHeader>
      <CardContent className="px-0">
        {rows.length === 0 ? (
          <MovementTable rows={rows} timezone={timezone} />
        ) : (
          <ul className="divide-y">
            {rows.map((m) => (
              <li key={m.id} className="flex items-center justify-between gap-3 px-6 py-2.5">
                <span className="flex min-w-0 flex-col">
                  <span className="truncate text-sm font-medium">{m.product.nameEn}</span>
                  <span className="truncate text-xs text-muted-foreground">
                    {[m.batch.number, m.reference?.label].filter(Boolean).join(" · ")}
                  </span>
                </span>
                <span className="flex shrink-0 flex-col items-end text-sm">
                  <Qty value={m.change} unit={m.product.unit} signed className="font-medium" />
                  <span className="text-xs text-muted-foreground">
                    {m.kind === "GRN_RECEIPT" ? "Received" : m.kind.startsWith("ADJUSTMENT") ? "Adjusted" : m.kind.startsWith("DELIVERY") ? "Delivery" : "Reversal"}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

async function ProductStockList({ searchParams }: { searchParams: PageProps<"/inventory">["searchParams"] }) {
  const raw = await searchParams;
  const params = parseProductStockParams(raw);
  const [{ rows, total, pageCount, page }, categories, { currency }] = await Promise.all([listProductStock(params), getCategoryFilterOptions(), getBusinessContext()]);
  const filtered = Boolean(params.q || params.category || params.stock || params.status !== "active");

  return (
    <section aria-labelledby="product-stock-heading" className="flex flex-col gap-3">
      <h2 id="product-stock-heading" className="text-base font-semibold">
        Product stock
      </h2>
      <ListCard
        toolbar={
          <>
            <SearchInput label="Search product stock" placeholder="Search English or Sinhala name, or code" />
            <FilterSelect
              param="category"
              label="Filter by category"
              options={[{ value: "", label: "All categories" }, ...categories.map((c) => ({ value: c.id, label: c.isActive ? c.name : `${c.name} (inactive)` }))]}
            />
            <FilterSelect
              param="stock"
              label="Filter by stock status"
              options={[
                { value: "", label: "All stock levels" },
                { value: "in", label: "In stock" },
                { value: "low", label: "Low stock" },
                { value: "out", label: "Out of stock" },
              ]}
            />
            <FilterSelect
              param="status"
              label="Filter by product status"
              options={[
                { value: "", label: "Active products" },
                { value: "inactive", label: "Inactive products" },
                { value: "all", label: "All products" },
              ]}
            />
            <SortSelect
              current={`${params.sort}:${params.dir}`}
              options={[
                { value: "name:asc", label: "Name (A–Z)" },
                { value: "name:desc", label: "Name (Z–A)" },
                { value: "available:asc", label: "Least stock first" },
                { value: "available:desc", label: "Most stock first" },
                { value: "value:desc", label: "Highest value first" },
              ]}
            />
            <ClearFilters params={["q", "category", "stock", "status"]} />
          </>
        }
      >
        {rows.length === 0 ? (
          <ListEmpty filtered={filtered} icon={Boxes} noun="products" createHint="Add products, then receive goods through a GRN to build up stock." />
        ) : (
          <>
            <div className="hidden md:block">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="pl-4">Product</TableHead>
                    <TableHead>Category</TableHead>
                    <TableHead className="text-right">Available</TableHead>
                    <TableHead className="text-right">Batches</TableHead>
                    <TableHead className="text-right">Reorder level</TableHead>
                    <TableHead className="text-right">Value (cost)</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="w-10">
                      <span className="sr-only">Open</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((row) => (
                    <TableRow key={row.id} data-testid="stock-row">
                      <TableCell className="max-w-72 pl-4">
                        <ProductLabel product={row} href={`/inventory/products/${row.id}`} />
                      </TableCell>
                      <TableCell>{row.category ?? <span className="text-muted-foreground">—</span>}</TableCell>
                      <TableCell className="text-right font-medium" data-testid="stock-available">
                        <Qty value={row.available} unit={row.unit} />
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{row.batches}</TableCell>
                      <TableCell className="text-right text-muted-foreground">
                        {Number(row.reorderLevel) > 0 ? <Qty value={row.reorderLevel} unit={row.unit} /> : "Not set"}
                      </TableCell>
                      <TableCell className="text-right tabular-nums" data-testid="stock-value">
                        {formatMoney(row.value, currency)}
                      </TableCell>
                      <TableCell>
                        <span className="flex flex-wrap gap-1">
                          <StockStatusBadge status={row.status} />
                          {!row.isActive && <ActiveBadge active={false} />}
                        </span>
                      </TableCell>
                      <TableCell>
                        <Link href={`/inventory/products/${row.id}`} className="flex size-8 items-center justify-center rounded-lg hover:bg-muted" aria-label={`Open stock for ${row.nameEn}`}>
                          <ChevronRight className="size-4" aria-hidden />
                        </Link>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            <ul className="divide-y md:hidden">
              {rows.map((row) => (
                <li key={row.id}>
                  <Link href={`/inventory/products/${row.id}`} className="flex items-start justify-between gap-3 px-4 py-3 hover:bg-muted/50" data-testid="stock-row-mobile">
                    <span className="flex min-w-0 flex-col">
                      <span className="truncate font-medium">{row.nameEn}</span>
                      {row.nameSi && (
                        <span className="truncate text-sm text-muted-foreground" lang="si">
                          {row.nameSi}
                        </span>
                      )}
                      <span className="text-xs text-muted-foreground">
                        {row.batches} batch{row.batches === 1 ? "" : "es"} · {formatMoney(row.value, currency)}
                      </span>
                    </span>
                    <span className="flex shrink-0 flex-col items-end gap-1 text-sm">
                      <Qty value={row.available} unit={row.unit} className="font-medium" />
                      <StockStatusBadge status={row.status} />
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </>
        )}
        <Pagination pathname="/inventory" searchParams={raw} page={page} pageCount={pageCount} total={total} pageSize={PAGE_SIZE} noun="products" />
      </ListCard>
    </section>
  );
}
