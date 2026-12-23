import "server-only";

import { verifySession } from "@/lib/auth/dal";
import type { Prisma } from "@/lib/generated/prisma/client";
import { PAGE_SIZE, type ListParams, type RawSearchParams, parseListParams, statusWhere } from "@/lib/list-params";
import { prisma } from "@/lib/prisma";

export const CATEGORY_SORTS = ["name", "products", "updated"] as const;
export type CategorySort = (typeof CATEGORY_SORTS)[number];
export type CategoryListParams = ListParams<CategorySort>;

export function parseCategoryListParams(raw: RawSearchParams): CategoryListParams {
  return parseListParams(raw, CATEGORY_SORTS, { sort: "name", dir: "asc" });
}

export type CategoryRow = {
  id: string;
  name: string;
  isActive: boolean;
  productCount: number;
  activeProductCount: number;
  updatedAt: string;
};

export async function listCategories(params: CategoryListParams) {
  await verifySession();
  const where: Prisma.CategoryWhereInput = {
    ...statusWhere(params.status),
    ...(params.q ? { name: { contains: params.q, mode: "insensitive" } } : {}),
  };
  const orderBy: Prisma.CategoryOrderByWithRelationInput[] =
    params.sort === "products"
      ? [{ products: { _count: params.dir } }, { name: "asc" }]
      : params.sort === "updated"
        ? [{ updatedAt: params.dir }]
        : [{ name: params.dir }];

  const total = await prisma.category.count({ where });
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(params.page, pageCount);
  const categories = await prisma.category.findMany({
    where,
    orderBy,
    skip: (page - 1) * PAGE_SIZE,
    take: PAGE_SIZE,
    select: { id: true, name: true, isActive: true, updatedAt: true, _count: { select: { products: true } } },
  });
  const active = await prisma.product.groupBy({
    by: ["categoryId"],
    where: { categoryId: { in: categories.map((c) => c.id) }, isActive: true },
    _count: true,
  });
  const activeCounts = new Map(active.map((row) => [row.categoryId, row._count]));

  const rows: CategoryRow[] = categories.map((c) => ({
    id: c.id,
    name: c.name,
    isActive: c.isActive,
    productCount: c._count.products,
    activeProductCount: activeCounts.get(c.id) ?? 0,
    updatedAt: c.updatedAt.toISOString(),
  }));
  return { rows, total, pageCount };
}
