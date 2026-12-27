import "server-only";

import { verifySession } from "@/lib/auth/dal";
import { Prisma } from "@/lib/generated/prisma/client";
import { PAGE_SIZE, type ListParams, type RawSearchParams, first, parseListParams, statusWhere } from "@/lib/list-params";
import { getShopOpening, shopBalances } from "@/lib/finance/queries";
import { prisma } from "@/lib/prisma";

export const SHOP_SORTS = ["name", "city", "updated"] as const;
export type ShopSort = (typeof SHOP_SORTS)[number];
export type ShopListParams = ListParams<ShopSort> & { city: string };

export function parseShopListParams(raw: RawSearchParams): ShopListParams {
  return { ...parseListParams(raw, SHOP_SORTS, { sort: "name", dir: "asc" }), city: first(raw, "city").normalize("NFC").trim().slice(0, 100) };
}

/** Shop outstanding from records (SRS 5.2 + Stage 9): invoices - payments + increases - reductions. */
async function receivables(shopIds: string[]) {
  const balances = await shopBalances(shopIds);
  return new Map(shopIds.map((id) => [id, { outstanding: balances.get(id)?.outstanding ?? "0.00", invoices: balances.get(id)?.invoices ?? 0 }]));
}

export type ShopRow = {
  id: string;
  name: string;
  ownerName: string | null;
  phone: string | null;
  city: string | null;
  isActive: boolean;
  outstanding: string;
  invoices: number;
};

export async function listShops(params: ShopListParams) {
  await verifySession();
  const where: Prisma.ShopWhereInput = {
    ...statusWhere(params.status),
    ...(params.city ? { city: { equals: params.city, mode: "insensitive" } } : {}),
    ...(params.q
      ? {
          OR: [
            { name: { contains: params.q, mode: "insensitive" } },
            { ownerName: { contains: params.q, mode: "insensitive" } },
            { phone: { contains: params.q } },
            { email: { contains: params.q, mode: "insensitive" } },
            { city: { contains: params.q, mode: "insensitive" } },
            { address: { contains: params.q, mode: "insensitive" } },
          ],
        }
      : {}),
  };
  const orderBy: Prisma.ShopOrderByWithRelationInput[] =
    params.sort === "city"
      ? [{ city: { sort: params.dir, nulls: "last" } }, { name: "asc" }]
      : params.sort === "updated"
        ? [{ updatedAt: params.dir }]
        : [{ name: params.dir }, { id: "asc" }];

  const total = await prisma.shop.count({ where });
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(params.page, pageCount);
  const shops = await prisma.shop.findMany({
    where,
    orderBy,
    skip: (page - 1) * PAGE_SIZE,
    take: PAGE_SIZE,
    select: { id: true, name: true, ownerName: true, phone: true, city: true, isActive: true },
  });
  const balances = await receivables(shops.map((s) => s.id));
  const rows: ShopRow[] = shops.map((s) => ({ ...s, ...(balances.get(s.id) ?? { outstanding: "0.00", invoices: 0 }) }));
  return { rows, total, pageCount };
}

/** Distinct cities for the filter. */
export async function listShopCities(): Promise<string[]> {
  await verifySession();
  const rows = await prisma.shop.findMany({
    where: { city: { not: null } },
    distinct: ["city"],
    orderBy: { city: "asc" },
    select: { city: true },
  });
  return rows.map((row) => row.city).filter((city): city is string => Boolean(city));
}

export async function getShop(id: string) {
  await verifySession();
  const shop = await prisma.shop.findUnique({
    where: { id },
    include: { _count: { select: { deliveries: true, customerPayments: true, balanceAdjustments: true } } },
  });
  if (!shop) return null;
  const [balances, opening] = await Promise.all([shopBalances([id]), getShopOpening(id)]);
  const balance = balances.get(id);
  const { _count, ...fields } = shop;
  return {
    ...fields,
    createdAt: shop.createdAt.toISOString(),
    updatedAt: shop.updatedAt.toISOString(),
    outstanding: balance?.outstanding ?? "0.00",
    /** Account figures (T124): invoiced, received, the opening balance, outstanding now. */
    account: { invoiced: balance?.invoiced ?? "0.00", paid: balance?.paid ?? "0.00", increases: balance?.increases ?? "0.00", reductions: balance?.reductions ?? "0.00" },
    opening,
    counts: { deliveries: _count.deliveries, payments: _count.customerPayments },
    inUse: _count.deliveries > 0 || _count.customerPayments > 0 || _count.balanceAdjustments > 0,
  };
}
export type ShopDetail = NonNullable<Awaited<ReturnType<typeof getShop>>>;
