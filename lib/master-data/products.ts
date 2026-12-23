import "server-only";

import { verifySession } from "@/lib/auth/dal";
import { Prisma } from "@/lib/generated/prisma/client";
import { BatchStatus } from "@/lib/generated/prisma/enums";
import { PAGE_SIZE, type ListParams, type RawSearchParams, first, parseListParams, statusWhere } from "@/lib/list-params";
import { prisma } from "@/lib/prisma";

/** Product queries (owner-facing). Every export verifies the session. */

export const PRODUCT_SORTS = ["name", "sku", "category", "updated"] as const;
export type ProductSort = (typeof PRODUCT_SORTS)[number];

export type ProductListParams = ListParams<ProductSort> & { category: string };

export function parseProductListParams(raw: RawSearchParams): ProductListParams {
  const base = parseListParams(raw, PRODUCT_SORTS, { sort: "name", dir: "asc" });
  const category = first(raw, "category");
  return { ...base, category: category === "none" || /^[0-9a-f-]{36}$/i.test(category) ? category : "" };
}

export type ProductRow = {
  id: string;
  nameEn: string;
  nameSi: string | null;
  sku: string | null;
  category: string | null;
  unit: string;
  imageUrl: string | null;
  minimumStock: string;
  available: string;
  isActive: boolean;
};

function productWhere(params: ProductListParams): Prisma.ProductWhereInput {
  const and: Prisma.ProductWhereInput[] = [statusWhere(params.status)];
  if (params.q) {
    and.push({
      OR: [
        { nameEn: { contains: params.q, mode: "insensitive" } },
        { nameSi: { contains: params.q } }, // Sinhala has no letter case
        { sku: { contains: params.q.toUpperCase() } },
      ],
    });
  }
  if (params.category === "none") and.push({ categoryId: null });
  else if (params.category) and.push({ categoryId: params.category });
  return { AND: and };
}

function productOrder(params: ProductListParams): Prisma.ProductOrderByWithRelationInput[] {
  const dir = params.dir;
  switch (params.sort) {
    case "sku":
      return [{ sku: { sort: dir, nulls: "last" } }, { nameEn: "asc" }];
    case "category":
      return [{ category: { name: dir } }, { nameEn: "asc" }];
    case "updated":
      return [{ updatedAt: dir }];
    default:
      return [{ nameEn: dir }, { id: "asc" }];
  }
}

/** Available stock (FR-PROD-16): sum of remaining quantity in ACTIVE batches. */
async function availableStock(productIds: string[]): Promise<Map<string, string>> {
  if (productIds.length === 0) return new Map();
  const rows = await prisma.stockBatch.groupBy({
    by: ["productId"],
    where: { productId: { in: productIds }, status: BatchStatus.ACTIVE },
    _sum: { remainingQuantity: true },
  });
  return new Map(rows.map((row) => [row.productId, (row._sum.remainingQuantity ?? new Prisma.Decimal(0)).toString()]));
}

export async function listProducts(params: ProductListParams): Promise<{ rows: ProductRow[]; total: number; pageCount: number }> {
  await verifySession();
  const where = productWhere(params);
  const total = await prisma.product.count({ where });
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(params.page, pageCount);

  const products = await prisma.product.findMany({
    where,
    orderBy: productOrder(params),
    skip: (page - 1) * PAGE_SIZE,
    take: PAGE_SIZE,
    select: {
      id: true,
      nameEn: true,
      nameSi: true,
      sku: true,
      imageUrl: true,
      minimumStock: true,
      isActive: true,
      category: { select: { name: true } },
      unit: { select: { symbol: true } },
    },
  });
  const stock = await availableStock(products.map((p) => p.id));

  return {
    total,
    pageCount,
    rows: products.map((p) => ({
      id: p.id,
      nameEn: p.nameEn,
      nameSi: p.nameSi,
      sku: p.sku,
      category: p.category?.name ?? null,
      unit: p.unit.symbol,
      imageUrl: p.imageUrl,
      minimumStock: p.minimumStock.toString(),
      available: stock.get(p.id) ?? "0",
      isActive: p.isActive,
    })),
  };
}

export type ProductUsage = {
  purchaseLines: number;
  batches: number;
  grnLines: number;
  deliveryLines: number;
  stockMovements: number;
};

export function isProductInUse(usage: ProductUsage): boolean {
  return Object.values(usage).some((count) => count > 0);
}

export async function getProductUsage(productId: string): Promise<ProductUsage> {
  const counts = await prisma.product.findUnique({
    where: { id: productId },
    select: {
      _count: {
        select: { purchaseLines: true, stockBatches: true, grnLines: true, deliveryLines: true, stockMovements: true },
      },
    },
  });
  const c = counts?._count;
  return {
    purchaseLines: c?.purchaseLines ?? 0,
    batches: c?.stockBatches ?? 0,
    grnLines: c?.grnLines ?? 0,
    deliveryLines: c?.deliveryLines ?? 0,
    stockMovements: c?.stockMovements ?? 0,
  };
}

export async function getProduct(id: string) {
  await verifySession();
  const product = await prisma.product.findUnique({
    where: { id },
    include: {
      category: { select: { id: true, name: true, isActive: true } },
      unit: { select: { id: true, name: true, symbol: true, allowsDecimal: true } },
    },
  });
  if (!product) return null;

  const [usage, stock, activeBatches] = await Promise.all([
    getProductUsage(id),
    availableStock([id]),
    prisma.stockBatch.count({ where: { productId: id, status: BatchStatus.ACTIVE, remainingQuantity: { gt: 0 } } }),
  ]);

  return {
    id: product.id,
    nameEn: product.nameEn,
    nameSi: product.nameSi,
    sku: product.sku,
    description: product.description,
    category: product.category,
    unit: product.unit,
    minimumStock: product.minimumStock.toString(),
    isActive: product.isActive,
    image: product.imageUrl
      ? {
          url: product.imageUrl,
          width: product.imageWidth,
          height: product.imageHeight,
          format: product.imageFormat,
          bytes: product.imageBytes,
          updatedAt: product.imageUpdatedAt?.toISOString() ?? null,
        }
      : null,
    createdAt: product.createdAt.toISOString(),
    updatedAt: product.updatedAt.toISOString(),
    available: stock.get(id) ?? "0",
    activeBatches,
    usage,
    inUse: isProductInUse(usage),
  };
}
export type ProductDetail = NonNullable<Awaited<ReturnType<typeof getProduct>>>;

/** Choices for the product form. Inactive categories are hidden except the current one. */
export async function getProductFormOptions(currentCategoryId?: string | null) {
  await verifySession();
  const [categories, units] = await Promise.all([
    prisma.category.findMany({
      where: { OR: [{ isActive: true }, ...(currentCategoryId ? [{ id: currentCategoryId }] : [])] },
      orderBy: { name: "asc" },
      select: { id: true, name: true, isActive: true },
    }),
    prisma.unit.findMany({
      where: { isActive: true },
      orderBy: { name: "asc" },
      select: { id: true, name: true, symbol: true, allowsDecimal: true },
    }),
  ]);
  return { categories, units };
}
export type ProductFormOptions = Awaited<ReturnType<typeof getProductFormOptions>>;

/** Categories for the list filter (all, including inactive). */
export async function getCategoryFilterOptions() {
  await verifySession();
  return prisma.category.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true, isActive: true } });
}
