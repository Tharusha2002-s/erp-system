import "server-only";

import { verifySession } from "@/lib/auth/dal";
import { Prisma } from "@/lib/generated/prisma/client";
import { PaymentStatus, RecordStatus } from "@/lib/generated/prisma/enums";
import { PAGE_SIZE, type ListParams, type RawSearchParams, first, parseListParams, statusWhere } from "@/lib/list-params";
import { prisma } from "@/lib/prisma";
import { fromDbDate } from "@/lib/time";

export const SHOP_SORTS = ["name", "city", "updated"] as const;
export type ShopSort = (typeof SHOP_SORTS)[number];
export type ShopListParams = ListParams<ShopSort> & { city: string };

export function parseShopListParams(raw: RawSearchParams): ShopListParams {
  return { ...parseListParams(raw, SHOP_SORTS, { sort: "name", dir: "asc" }), city: first(raw, "city").normalize("NFC").trim().slice(0, 100) };
}

const ZERO = new Prisma.Decimal(0);

/** Shop outstanding (SRS 5.2): invoice total - payments - approved adjustments, posted only. */
async function receivables(shopIds: string[]) {
  if (shopIds.length === 0) return new Map<string, { outstanding: string; invoices: number }>();
  const [open, all] = await Promise.all([
    prisma.delivery.groupBy({
      by: ["shopId"],
      where: { shopId: { in: shopIds }, status: RecordStatus.POSTED, paymentStatus: { not: PaymentStatus.PAID } },
      _sum: { totalAmount: true, paidAmount: true, adjustedAmount: true },
    }),
    prisma.delivery.groupBy({ by: ["shopId"], where: { shopId: { in: shopIds }, status: RecordStatus.POSTED }, _count: true }),
  ]);
  const counts = new Map(all.map((row) => [row.shopId, row._count]));
  const map = new Map<string, { outstanding: string; invoices: number }>();
  for (const id of shopIds) map.set(id, { outstanding: "0.00", invoices: counts.get(id) ?? 0 });
  for (const row of open) {
    const s = row._sum;
    const outstanding = (s.totalAmount ?? ZERO).minus(s.paidAmount ?? ZERO).minus(s.adjustedAmount ?? ZERO);
    map.set(row.shopId, { outstanding: outstanding.toFixed(2), invoices: counts.get(row.shopId) ?? 0 });
  }
  return map;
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
    include: { _count: { select: { deliveries: true, customerPayments: true } } },
  });
  if (!shop) return null;
  const [balance, recentInvoices] = await Promise.all([
    receivables([id]),
    prisma.delivery.findMany({
      where: { shopId: id },
      orderBy: [{ deliveryDate: "desc" }, { createdAt: "desc" }],
      take: 5,
      select: { id: true, invoiceNumber: true, deliveryDate: true, totalAmount: true, paymentStatus: true, status: true },
    }),
  ]);
  const { _count, ...fields } = shop;
  return {
    ...fields,
    createdAt: shop.createdAt.toISOString(),
    updatedAt: shop.updatedAt.toISOString(),
    outstanding: balance.get(id)?.outstanding ?? "0.00",
    counts: { deliveries: _count.deliveries, payments: _count.customerPayments },
    inUse: _count.deliveries > 0 || _count.customerPayments > 0,
    recentInvoices: recentInvoices.map((d) => ({
      id: d.id,
      number: d.invoiceNumber,
      date: fromDbDate(d.deliveryDate),
      total: d.totalAmount.toFixed(2),
      paymentStatus: d.paymentStatus,
      status: d.status,
    })),
  };
}
export type ShopDetail = NonNullable<Awaited<ReturnType<typeof getShop>>>;
