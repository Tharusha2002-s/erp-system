import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { ChevronRight, Package, Plus } from "lucide-react";
import { ClearFilters, FilterSelect, SearchInput, SortSelect } from "@/components/list/list-controls";
import { ListCard, ListEmpty, Pagination, SortableHead } from "@/components/list/list-parts";
import { ListSkeleton, PageIntro, ProductsSubNav } from "@/components/page-parts";
import { ProductImage } from "@/components/products/product-image";
import { ActiveBadge, StockStatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatQuantity } from "@/lib/format";
import { stockStatusOf } from "@/lib/inventory/rules";
import { PAGE_SIZE } from "@/lib/list-params";
import { getCategoryFilterOptions, listProducts, parseProductListParams, type ProductRow } from "@/lib/master-data/products";

export const metadata: Metadata = { title: "Products" };

export default function ProductsPage({ searchParams }: PageProps<"/products">) {
  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-5">
      <ProductsSubNav active="products" />
      <PageIntro
        description="Products with English and Sinhala names, codes, units and photos."
        actions={
          <Button asChild className="h-9 px-4">
            <Link href="/products/new">
              <Plus aria-hidden />
              New product
            </Link>
          </Button>
        }
      />
      <Suspense fallback={<ListSkeleton />}>
        <ProductList searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

function StockCell({ row }: { row: ProductRow }) {
  // Same rule as the inventory pages; inactive products never raise alerts.
  const status = stockStatusOf(row.available, row.minimumStock);
  return (
    <div className="flex flex-col items-end gap-1">
      <span className="tabular-nums">
        {formatQuantity(row.available)} {row.unit}
      </span>
      {row.isActive && status !== "IN_STOCK" && <StockStatusBadge status={status} />}
    </div>
  );
}

async function ProductList({ searchParams }: { searchParams: PageProps<"/products">["searchParams"] }) {
  const raw = await searchParams;
  const params = parseProductListParams(raw);
  const [{ rows, total, pageCount }, categories] = await Promise.all([listProducts(params), getCategoryFilterOptions()]);
  const filtered = Boolean(params.q || params.category || params.status !== "all");
  const sortProps = { pathname: "/products", searchParams: raw, sort: params.sort, dir: params.dir };

  return (
    <ListCard
      toolbar={
        <>
          <SearchInput label="Search products" placeholder="Search English or Sinhala name, or code" />
          <FilterSelect
            param="category"
            label="Filter by category"
            options={[
              { value: "", label: "All categories" },
              { value: "none", label: "No category" },
              ...categories.map((c) => ({ value: c.id, label: c.isActive ? c.name : `${c.name} (inactive)` })),
            ]}
          />
          <FilterSelect
            param="status"
            label="Filter by status"
            options={[
              { value: "", label: "All statuses" },
              { value: "active", label: "Active" },
              { value: "inactive", label: "Inactive" },
            ]}
          />
          <SortSelect
            current={`${params.sort}:${params.dir}`}
            options={[
              { value: "name:asc", label: "Name (A–Z)" },
              { value: "name:desc", label: "Name (Z–A)" },
              { value: "sku:asc", label: "Code (A–Z)" },
              { value: "category:asc", label: "Category (A–Z)" },
              { value: "updated:desc", label: "Recently updated" },
            ]}
          />
          <ClearFilters params={["q", "category", "status"]} />
        </>
      }
    >
      {rows.length === 0 ? (
        <ListEmpty filtered={filtered} icon={Package} noun="products" createHint="Add your first product with “New product”." />
      ) : (
        <>
          {/* Desktop / tablet: table */}
          <div className="hidden md:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <SortableHead label="Product" column="name" {...sortProps} className="pl-4" />
                  <SortableHead label="Code" column="sku" {...sortProps} />
                  <SortableHead label="Category" column="category" {...sortProps} />
                  <TableHead className="text-right">Available stock</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="w-10">
                    <span className="sr-only">Open</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row) => (
                  <TableRow key={row.id} data-testid="product-row">
                    <TableCell className="pl-4">
                      <div className="flex items-center gap-3">
                        <ProductImage url={row.imageUrl} alt={row.nameEn} size={40} />
                        <div className="flex min-w-0 flex-col">
                          <Link href={`/products/${row.id}`} className="truncate font-medium hover:underline">
                            {row.nameEn}
                          </Link>
                          {row.nameSi && (
                            <span className="truncate text-sm text-muted-foreground" lang="si">
                              {row.nameSi}
                            </span>
                          )}
                        </div>
                      </div>
                    </TableCell>
                    <TableCell className="font-mono text-xs">{row.sku ?? <span className="text-muted-foreground">—</span>}</TableCell>
                    <TableCell>{row.category ?? <span className="text-muted-foreground">—</span>}</TableCell>
                    <TableCell className="text-right">
                      <StockCell row={row} />
                    </TableCell>
                    <TableCell>
                      <ActiveBadge active={row.isActive} />
                    </TableCell>
                    <TableCell>
                      <Link href={`/products/${row.id}`} className="flex size-8 items-center justify-center rounded-lg hover:bg-muted" aria-label={`Open ${row.nameEn}`}>
                        <ChevronRight className="size-4" aria-hidden />
                      </Link>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>

          {/* Phones: cards */}
          <ul className="divide-y md:hidden">
            {rows.map((row) => (
              <li key={row.id}>
                <Link href={`/products/${row.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-muted/50">
                  <ProductImage url={row.imageUrl} alt={row.nameEn} size={48} />
                  <div className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate font-medium">{row.nameEn}</span>
                    {row.nameSi && (
                      <span className="truncate text-sm text-muted-foreground" lang="si">
                        {row.nameSi}
                      </span>
                    )}
                    <span className="truncate text-xs text-muted-foreground">
                      {[row.sku, row.category].filter(Boolean).join(" · ") || "No code or category"}
                    </span>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1 text-sm">
                    <StockCell row={row} />
                    {!row.isActive && <ActiveBadge active={false} />}
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
      <Pagination pathname="/products" searchParams={raw} page={params.page} pageCount={pageCount} total={total} pageSize={PAGE_SIZE} noun="products" />
    </ListCard>
  );
}
