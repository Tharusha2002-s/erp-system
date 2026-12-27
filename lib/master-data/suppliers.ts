import "server-only";

import { verifySession } from "@/lib/auth/dal";
import { getSupplierOpening, supplierBalances } from "@/lib/finance/queries";
import type { Prisma } from "@/lib/generated/prisma/client";
import { PAGE_SIZE, type ListParams, type RawSearchParams, parseListParams, statusWhere } from "@/lib/list-params";
import { prisma } from "@/lib/prisma";
import { fromDbDate } from "@/lib/time";

export const SUPPLIER_SORTS = ["name", "updated"] as const;
export type SupplierSort = (typeof SUPPLIER_SORTS)[number];
export type SupplierListParams = ListParams<SupplierSort>;

export function parseSupplierListParams(raw: RawSearchParams): SupplierListParams {
  return parseListParams(raw, SUPPLIER_SORTS, { sort: "name", dir: "asc" });
}

/** Supplier payable (SRS 5.2 + T124): purchases - payments - credits, plus any opening balance still owed. */
async function payables(supplierIds: string[]) {
  const balances = await supplierBalances(supplierIds);
  return new Map(supplierIds.map((id) => [id, { outstanding: balances.get(id)?.outstanding ?? "0.00", purchases: balances.get(id)?.purchaseCount ?? 0 }]));
}

export type SupplierRow = {
  id: string;
  name: string;
  contactPerson: string | null;
  phone: string | null;
  email: string | null;
  isActive: boolean;
  outstanding: string;
  purchases: number;
};

export async function listSuppliers(params: SupplierListParams) {
  await verifySession();
  const where: Prisma.SupplierWhereInput = {
    ...statusWhere(params.status),
    ...(params.q
      ? {
          OR: [
            { name: { contains: params.q, mode: "insensitive" } },
            { contactPerson: { contains: params.q, mode: "insensitive" } },
            { phone: { contains: params.q } },
            { email: { contains: params.q, mode: "insensitive" } },
            { registrationNo: { contains: params.q, mode: "insensitive" } },
          ],
        }
      : {}),
  };
  const total = await prisma.supplier.count({ where });
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(params.page, pageCount);
  const suppliers = await prisma.supplier.findMany({
    where,
    orderBy: params.sort === "updated" ? [{ updatedAt: params.dir }] : [{ name: params.dir }, { id: "asc" }],
    skip: (page - 1) * PAGE_SIZE,
    take: PAGE_SIZE,
    select: { id: true, name: true, contactPerson: true, phone: true, email: true, isActive: true },
  });
  const balances = await payables(suppliers.map((s) => s.id));
  const rows: SupplierRow[] = suppliers.map((s) => ({ ...s, ...(balances.get(s.id) ?? { outstanding: "0.00", purchases: 0 }) }));
  return { rows, total, pageCount };
}

export async function getSupplier(id: string) {
  await verifySession();
  const supplier = await prisma.supplier.findUnique({
    where: { id },
    include: { _count: { select: { purchases: true, grns: true, supplierPayments: true, stockBatches: true, openingBalances: true } } },
  });
  if (!supplier) return null;
  const [balances, opening, recentPurchases] = await Promise.all([
    supplierBalances([id]),
    getSupplierOpening(id),
    prisma.purchase.findMany({
      where: { supplierId: id },
      orderBy: [{ purchaseDate: "desc" }, { createdAt: "desc" }],
      take: 5,
      select: { id: true, purchaseNumber: true, purchaseDate: true, totalAmount: true, paymentStatus: true, status: true },
    }),
  ]);
  const { _count, ...fields } = supplier;
  return {
    ...fields,
    createdAt: supplier.createdAt.toISOString(),
    updatedAt: supplier.updatedAt.toISOString(),
    outstanding: balances.get(id)?.outstanding ?? "0.00",
    /** Account figures (T124): purchases, paid, credits, the opening balance. */
    account: balances.get(id) ?? null,
    opening,
    counts: { purchases: _count.purchases, grns: _count.grns, payments: _count.supplierPayments, batches: _count.stockBatches },
    inUse: Object.values(_count).some((count) => count > 0),
    recentPurchases: recentPurchases.map((p) => ({
      id: p.id,
      number: p.purchaseNumber,
      date: fromDbDate(p.purchaseDate),
      total: p.totalAmount.toFixed(2),
      paymentStatus: p.paymentStatus,
      status: p.status,
    })),
  };
}
export type SupplierDetail = NonNullable<Awaited<ReturnType<typeof getSupplier>>>;
