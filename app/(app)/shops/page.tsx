import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { ChevronRight, Plus, Store } from "lucide-react";
import { ClearFilters, FilterSelect, SearchInput, SortSelect } from "@/components/list/list-controls";
import { ListCard, ListEmpty, Pagination, SortableHead } from "@/components/list/list-parts";
import { ListSkeleton, PageIntro } from "@/components/page-parts";
import { ActiveBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getBusinessContext } from "@/lib/business-context";
import { formatMoney } from "@/lib/format";
import { PAGE_SIZE } from "@/lib/list-params";
import { listShopCities, listShops, parseShopListParams } from "@/lib/master-data/shops";

export const metadata: Metadata = { title: "Shops" };

export default function ShopsPage({ searchParams }: PageProps<"/shops">) {
  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-5">
      <PageIntro
        description="Retail shops you deliver to, with contacts and outstanding balances."
        actions={
          <Button asChild className="h-9 px-4">
            <Link href="/shops/new">
              <Plus aria-hidden />
              New shop
            </Link>
          </Button>
        }
      />
      <Suspense fallback={<ListSkeleton />}>
        <ShopList searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function ShopList({ searchParams }: { searchParams: PageProps<"/shops">["searchParams"] }) {
  const raw = await searchParams;
  const params = parseShopListParams(raw);
  const [{ rows, total, pageCount }, cities, { currency }] = await Promise.all([listShops(params), listShopCities(), getBusinessContext()]);
  const sortProps = { pathname: "/shops", searchParams: raw, sort: params.sort, dir: params.dir };
  const filtered = Boolean(params.q || params.city || params.status !== "all");

  return (
    <ListCard
      toolbar={
        <>
          <SearchInput label="Search shops" placeholder="Search name, owner, phone, city" />
          <FilterSelect
            param="city"
            label="Filter by city"
            options={[{ value: "", label: "All cities" }, ...cities.map((city) => ({ value: city, label: city }))]}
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
              { value: "city:asc", label: "City (A–Z)" },
              { value: "updated:desc", label: "Recently updated" },
            ]}
          />
          <ClearFilters params={["q", "city", "status"]} />
        </>
      }
    >
      {rows.length === 0 ? (
        <ListEmpty filtered={filtered} icon={Store} noun="shops" createHint="Add your first shop with “New shop”." />
      ) : (
        <>
          <div className="hidden md:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <SortableHead label="Shop" column="name" {...sortProps} className="pl-4" />
                  <SortableHead label="City" column="city" {...sortProps} />
                  <TableHead>Owner / contact</TableHead>
                  <TableHead className="text-right">Outstanding</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="w-10">
                    <span className="sr-only">Open</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row) => (
                  <TableRow key={row.id} data-testid="shop-row">
                    <TableCell className="pl-4">
                      <Link href={`/shops/${row.id}`} className="font-medium hover:underline">
                        {row.name}
                      </Link>
                    </TableCell>
                    <TableCell>{row.city ?? <span className="text-muted-foreground">—</span>}</TableCell>
                    <TableCell>
                      <span className="block">{row.ownerName ?? <span className="text-muted-foreground">—</span>}</span>
                      {row.phone && <span className="block text-xs text-muted-foreground">{row.phone}</span>}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatMoney(row.outstanding, currency)}
                      <span className="block text-xs text-muted-foreground">
                        {row.invoices} invoice{row.invoices === 1 ? "" : "s"}
                      </span>
                    </TableCell>
                    <TableCell>
                      <ActiveBadge active={row.isActive} />
                    </TableCell>
                    <TableCell>
                      <Link href={`/shops/${row.id}`} className="flex size-8 items-center justify-center rounded-lg hover:bg-muted" aria-label={`Open ${row.name}`}>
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
                <Link href={`/shops/${row.id}`} className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-muted/50">
                  <div className="flex min-w-0 flex-col">
                    <span className="truncate font-medium">{row.name}</span>
                    <span className="truncate text-xs text-muted-foreground">{[row.city, row.ownerName, row.phone].filter(Boolean).join(" · ") || "No contact details"}</span>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1 text-sm">
                    <span className="tabular-nums">{formatMoney(row.outstanding, currency)}</span>
                    {!row.isActive && <ActiveBadge active={false} />}
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
      <Pagination pathname="/shops" searchParams={raw} page={params.page} pageCount={pageCount} total={total} pageSize={PAGE_SIZE} noun="shops" />
    </ListCard>
  );
}
