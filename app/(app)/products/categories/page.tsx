import { Suspense } from "react";
import type { Metadata } from "next";
import { Plus, Tags } from "lucide-react";
import { ClearFilters, FilterSelect, SearchInput } from "@/components/list/list-controls";
import { ListCard, ListEmpty, Pagination, SortableHead } from "@/components/list/list-parts";
import { ListSkeleton, PageIntro, ProductsSubNav } from "@/components/page-parts";
import { CategoryDialog } from "@/components/products/category-dialog";
import { CategoryRowActions } from "@/components/products/category-row-actions";
import { ActiveBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PAGE_SIZE } from "@/lib/list-params";
import { listCategories, parseCategoryListParams } from "@/lib/master-data/categories";

export const metadata: Metadata = { title: "Categories" };

export default function CategoriesPage({ searchParams }: PageProps<"/products/categories">) {
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-5">
      <ProductsSubNav active="categories" />
      <PageIntro
        description="Group products into categories. Inactive categories stay on their products but aren't offered for new ones."
        actions={
          <CategoryDialog
            trigger={
              <Button className="h-9 px-4">
                <Plus aria-hidden />
                New category
              </Button>
            }
          />
        }
      />
      <Suspense fallback={<ListSkeleton rows={5} />}>
        <CategoryList searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function CategoryList({ searchParams }: { searchParams: PageProps<"/products/categories">["searchParams"] }) {
  const raw = await searchParams;
  const params = parseCategoryListParams(raw);
  const { rows, total, pageCount } = await listCategories(params);
  const sortProps = { pathname: "/products/categories", searchParams: raw, sort: params.sort, dir: params.dir };

  return (
    <ListCard
      toolbar={
        <>
          <SearchInput label="Search categories" placeholder="Search categories" />
          <FilterSelect
            param="status"
            label="Filter by status"
            options={[
              { value: "", label: "All statuses" },
              { value: "active", label: "Active" },
              { value: "inactive", label: "Inactive" },
            ]}
          />
          <ClearFilters params={["q", "status"]} />
        </>
      }
    >
      {rows.length === 0 ? (
        <ListEmpty filtered={Boolean(params.q || params.status !== "all")} icon={Tags} noun="categories" createHint="Create a category with “New category”." />
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <SortableHead label="Category" column="name" {...sortProps} className="pl-4" />
              <SortableHead label="Products" column="products" {...sortProps} defaultDir="desc" className="text-right" />
              <TableHead className="hidden sm:table-cell">Status</TableHead>
              <TableHead className="pr-4 text-right">
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.id} data-testid="category-row">
                <TableCell className="pl-4">
                  <div className="flex flex-col gap-1">
                    <span className="font-medium">{row.name}</span>
                    <span className="sm:hidden">
                      <ActiveBadge active={row.isActive} />
                    </span>
                  </div>
                </TableCell>
                <TableCell className="text-right tabular-nums" data-testid="category-product-count">
                  {row.productCount}
                  {row.productCount !== row.activeProductCount && (
                    <span className="block text-xs text-muted-foreground">{row.activeProductCount} active</span>
                  )}
                </TableCell>
                <TableCell className="hidden sm:table-cell">
                  <ActiveBadge active={row.isActive} />
                </TableCell>
                <TableCell className="pr-4">
                  <CategoryRowActions category={row} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      <Pagination pathname="/products/categories" searchParams={raw} page={params.page} pageCount={pageCount} total={total} pageSize={PAGE_SIZE} noun="categories" />
    </ListCard>
  );
}
