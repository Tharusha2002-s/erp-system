import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { CheckCircle2 } from "lucide-react";
import { EmptyState } from "@/components/empty-state";
import { ProductLabel, Qty } from "@/components/inventory/parts";
import { ReorderLevelDialog } from "@/components/inventory/reorder-level-dialog";
import { ClearFilters, FilterSelect, SearchInput } from "@/components/list/list-controls";
import { ListCard, Pagination } from "@/components/list/list-parts";
import { ListSkeleton, PageIntro } from "@/components/page-parts";
import { StockStatusBadge } from "@/components/status-badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { listProductStock, parseProductStockParams } from "@/lib/inventory/queries";
import { PAGE_SIZE } from "@/lib/list-params";
import { getCategoryFilterOptions } from "@/lib/master-data/products";

export const metadata: Metadata = { title: "Low stock" };

export default function LowStockPage({ searchParams }: PageProps<"/inventory/low-stock">) {
  return (
    <>
      <PageIntro description="Active products that are out of stock or at/below their reorder level, most urgent first. Inactive products never raise alerts." />
      <Suspense fallback={<ListSkeleton />}>
        <LowStockList searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function LowStockList({ searchParams }: { searchParams: PageProps<"/inventory/low-stock">["searchParams"] }) {
  const raw = await searchParams;
  const parsed = parseProductStockParams(raw, { stock: "alerts", sort: "urgency" });
  // Alerts only ever cover active products, low or out of stock.
  const params = { ...parsed, status: "active" as const, stock: parsed.stock === "low" || parsed.stock === "out" ? parsed.stock : ("alerts" as const) };
  const [{ rows, total, pageCount, page }, categories] = await Promise.all([listProductStock(params), getCategoryFilterOptions()]);
  const filtered = Boolean(params.q || params.category || params.stock !== "alerts");

  return (
    <ListCard
      toolbar={
        <>
          <SearchInput label="Search low-stock products" placeholder="Search English or Sinhala name, or code" />
          <FilterSelect
            param="stock"
            label="Filter by alert"
            options={[
              { value: "", label: "Low and out of stock" },
              { value: "low", label: "Low stock" },
              { value: "out", label: "Out of stock" },
            ]}
          />
          <FilterSelect
            param="category"
            label="Filter by category"
            options={[{ value: "", label: "All categories" }, ...categories.map((c) => ({ value: c.id, label: c.isActive ? c.name : `${c.name} (inactive)` }))]}
          />
          <ClearFilters params={["q", "stock", "category"]} />
        </>
      }
    >
      {rows.length === 0 ? (
        <EmptyState
          icon={CheckCircle2}
          title={filtered ? "No products match" : "No stock alerts"}
          description={filtered ? "Try a different search or clear the filters." : "Every active product is above its reorder level."}
        />
      ) : (
        <>
          <div className="hidden md:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-4">Product</TableHead>
                  <TableHead>Category</TableHead>
                  <TableHead className="text-right">Available</TableHead>
                  <TableHead className="text-right">Reorder level</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="pr-4 text-right">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row) => (
                  <TableRow key={row.id} data-testid="low-stock-row">
                    <TableCell className="max-w-72 pl-4">
                      <ProductLabel product={row} href={`/inventory/products/${row.id}`} />
                    </TableCell>
                    <TableCell>{row.category ?? <span className="text-muted-foreground">—</span>}</TableCell>
                    <TableCell className="text-right font-medium" data-testid="low-stock-available">
                      <Qty value={row.available} unit={row.unit} />
                    </TableCell>
                    <TableCell className="text-right" data-testid="low-stock-level">
                      {Number(row.reorderLevel) > 0 ? <Qty value={row.reorderLevel} unit={row.unit} /> : <span className="text-muted-foreground">Not set</span>}
                    </TableCell>
                    <TableCell>
                      <StockStatusBadge status={row.status} />
                    </TableCell>
                    <TableCell className="pr-4 text-right">
                      <ReorderLevelDialog productId={row.id} productName={row.nameEn} current={row.reorderLevel} unit={row.unit} allowsDecimal={row.allowsDecimal} compact />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <ul className="divide-y md:hidden">
            {rows.map((row) => (
              <li key={row.id} className="flex items-start justify-between gap-3 px-4 py-3" data-testid="low-stock-row-mobile">
                <span className="flex min-w-0 flex-col gap-1">
                  <Link href={`/inventory/products/${row.id}`} className="truncate font-medium hover:underline">
                    {row.nameEn}
                  </Link>
                  <span className="text-xs text-muted-foreground">
                    Reorder level: {Number(row.reorderLevel) > 0 ? <Qty value={row.reorderLevel} unit={row.unit} /> : "not set"}
                  </span>
                </span>
                <span className="flex shrink-0 flex-col items-end gap-1 text-sm">
                  <Qty value={row.available} unit={row.unit} className="font-medium" />
                  <StockStatusBadge status={row.status} />
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
      <Pagination pathname="/inventory/low-stock" searchParams={raw} page={page} pageCount={pageCount} total={total} pageSize={PAGE_SIZE} noun="products" />
    </ListCard>
  );
}
