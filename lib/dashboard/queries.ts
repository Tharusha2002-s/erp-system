import "server-only";

import { cache } from "react";
import { verifySession } from "@/lib/auth/dal";
import { getBusinessContext } from "@/lib/business-context";
import { sqlTable } from "@/lib/db/sql";
import { Prisma } from "@/lib/generated/prisma/client";
import { FulfilmentStatus, PaymentStatus, RecordStatus } from "@/lib/generated/prisma/enums";
import { shopBalances, supplierBalances } from "@/lib/finance/queries";
import { prisma } from "@/lib/prisma";
import { COMMITTED_PURCHASE_STATUSES } from "@/lib/purchases/rules";
import { calendarDateIn, fromDbDate, monthStartOf, toDbDate, trailingMonthKeys } from "@/lib/time";

/** Drafts and cancelled purchases never count in totals or payables. */
const committedPurchase = { in: [...COMMITTED_PURCHASE_STATUSES] };

/**
 * Owner dashboard queries (SRS 8.1).
 *
 * - Server-only, and every exported function verifies the session itself,
 *   so the data can't be reached without a valid owner session.
 * - Money is summed in PostgreSQL (NUMERIC) and combined with Prisma.Decimal;
 *   results are returned as decimal strings, never floats.
 * - Only POSTED records count; VOIDED documents are excluded everywhere.
 * - This dashboard is owner-facing: it may show stock cost and gross profit.
 *   Never reuse these functions for shop-facing pages (SRS 5.3).
 */

const Decimal = Prisma.Decimal;
type DecimalValue = InstanceType<typeof Decimal>;

const ZERO = new Decimal(0);
const dec = (value: DecimalValue | null | undefined): DecimalValue => value ?? ZERO;
const money = (value: DecimalValue): string => value.toFixed(2);

export type DashboardPeriod = {
  today: string; // YYYY-MM-DD in the business time zone
  monthStart: string; // YYYY-MM-01
  timezone: string;
  currency: string;
};

/** "Today" and "this month" in the business time zone. Deduped per request. */
export const getDashboardPeriod = cache(async (): Promise<DashboardPeriod> => {
  await verifySession();
  const { timezone, currency } = await getBusinessContext();
  const today = calendarDateIn(timezone);
  return { today, monthStart: monthStartOf(today), timezone, currency };
});

// ------------------------------------------------------------- summary ---

export type DashboardSummary = {
  period: DashboardPeriod;
  products: { active: number; inactive: number };
  stock: { value: string; batchesInStock: number };
  sales: { month: string; today: string; monthInvoices: number; monthCogs: string; monthGrossProfit: string };
  purchases: { month: string; today: string; monthCount: number };
  receivables: { outstanding: string; shops: number; invoices: number };
  /** Opening balances (T124) included: `purchases` counts unpaid purchases and unpaid opening balances. */
  payables: { outstanding: string; suppliers: number; purchases: number };
  /** Receivables - payables (T124): positive when shops owe more than we owe suppliers. */
  netPosition: string;
  cash: { collectionsMonth: string; supplierPaymentsMonth: string; expensesMonth: string; balance: string };
  counts: { activeShops: number; activeSuppliers: number; lowStockProducts: number };
  hasTransactions: boolean;
};

export const getDashboardSummary = cache(async (): Promise<DashboardSummary> => {
  await verifySession();
  const period = await getDashboardPeriod();
  const monthRange = { gte: toDbDate(period.monthStart), lte: toDbDate(period.today) };
  const todayDate = toDbDate(period.today);
  const posted = RecordStatus.POSTED;
  // Orders waiting for delivery (T134) are sales but not owed yet.
  const unsettled = { status: posted, fulfilmentStatus: FulfilmentStatus.DELIVERED, paymentStatus: { not: PaymentStatus.PAID } };
  const unsettledPurchase = { status: committedPurchase, paymentStatus: { not: PaymentStatus.PAID } };

  const [
    activeProducts,
    inactiveProducts,
    stock,
    salesMonth,
    salesToday,
    purchasesMonth,
    purchasesToday,
    receivables,
    payables,
    collections,
    supplierPayments,
    expenses,
    cashByDirection,
    activeShops,
    activeSuppliers,
    lowStock,
    anyDocument,
  ] = await Promise.all([
    prisma.product.count({ where: { isActive: true } }),
    prisma.product.count({ where: { isActive: false } }),
    // FR-STK-07: remaining quantity x batch buying price, rounded per batch
    // (as on the inventory pages and reports, so every total agrees to the cent).
    prisma.$queryRaw<{ value: DecimalValue | null; batches: number }[]>`
      SELECT SUM(ROUND(remaining_quantity * unit_cost, 2)) AS value,
             COUNT(*)::int AS batches
      FROM ${sqlTable("stock_batches")}
      WHERE status = 'ACTIVE' AND remaining_quantity > 0`,
    prisma.delivery.aggregate({
      // Sales: delivered orders only, on their delivery date (T135).
      where: { status: posted, fulfilmentStatus: FulfilmentStatus.DELIVERED, deliveryDate: monthRange },
      _sum: { totalAmount: true, cogsAmount: true },
      _count: true,
    }),
    prisma.delivery.aggregate({ where: { status: posted, fulfilmentStatus: FulfilmentStatus.DELIVERED, deliveryDate: todayDate }, _sum: { totalAmount: true } }),
    prisma.purchase.aggregate({ where: { status: committedPurchase, purchaseDate: monthRange }, _sum: { totalAmount: true }, _count: true }),
    prisma.purchase.aggregate({ where: { status: committedPurchase, purchaseDate: todayDate }, _sum: { totalAmount: true } }),
    // Outstanding = total - payments - approved adjustments (SRS 5.2).
    prisma.delivery.aggregate({
      where: unsettled,
      _sum: { totalAmount: true, paidAmount: true, adjustedAmount: true },
      _count: true,
    }),
    prisma.purchase.aggregate({
      where: unsettledPurchase,
      _sum: { totalAmount: true, paidAmount: true, adjustedAmount: true },
      _count: true,
    }),
    prisma.customerPayment.aggregate({ where: { status: posted, paymentDate: monthRange }, _sum: { amount: true } }),
    prisma.supplierPayment.aggregate({ where: { status: posted, paymentDate: monthRange }, _sum: { amount: true } }),
    prisma.expense.aggregate({ where: { status: posted, expenseDate: monthRange }, _sum: { amount: true } }),
    // Reversal entries carry the opposite direction, so IN - OUT is the net.
    prisma.cashbookEntry.groupBy({ by: ["direction"], _sum: { amount: true } }),
    prisma.shop.count({ where: { isActive: true } }),
    prisma.supplier.count({ where: { isActive: true } }),
    queryLowStock(0),
    Promise.all([
      prisma.purchase.count({ take: 1 }),
      prisma.delivery.count({ take: 1 }),
      prisma.customerPayment.count({ take: 1 }),
      prisma.supplierPayment.count({ take: 1 }),
      prisma.expense.count({ take: 1 }),
    ]),
  ]);

  const [balances, supplierOwed] = await Promise.all([shopBalances().then((m) => [...m.values()]), supplierBalances().then((m) => [...m.values()])]);
  const shopOwing = {
    total: balances.reduce((sum, b) => sum.plus(b.outstanding), new Prisma.Decimal(0)),
    shops: balances.filter((b) => new Prisma.Decimal(b.outstanding).greaterThan(0)).length,
    openIncreases: balances.reduce((n, b) => n + b.openItems, 0) - receivables._count,
  };
  // Supplier payables include opening balances (T124): the same figures as the payables page.
  const supplierOwing = {
    total: supplierOwed.reduce((sum, b) => sum.plus(b.outstanding), new Prisma.Decimal(0)),
    suppliers: supplierOwed.filter((b) => new Prisma.Decimal(b.outstanding).greaterThan(0)).length,
    openOpenings: supplierOwed.filter((b) => new Prisma.Decimal(b.openingOutstanding).greaterThan(0)).length,
  };

  const cashIn = dec(cashByDirection.find((row) => row.direction === "IN")?._sum.amount);
  const cashOut = dec(cashByDirection.find((row) => row.direction === "OUT")?._sum.amount);
  const salesMonthTotal = dec(salesMonth._sum.totalAmount);
  const cogsMonth = dec(salesMonth._sum.cogsAmount);

  return {
    period,
    products: { active: activeProducts, inactive: inactiveProducts },
    stock: { value: money(dec(stock[0]?.value)), batchesInStock: stock[0]?.batches ?? 0 },
    sales: {
      month: money(salesMonthTotal),
      today: money(dec(salesToday._sum.totalAmount)),
      monthInvoices: salesMonth._count,
      monthCogs: money(cogsMonth),
      monthGrossProfit: money(salesMonthTotal.minus(cogsMonth)),
    },
    purchases: {
      month: money(dec(purchasesMonth._sum.totalAmount)),
      today: money(dec(purchasesToday._sum.totalAmount)),
      monthCount: purchasesMonth._count,
    },
    // Shop balances include manual balance increases (Stage 9); unpaid invoices are counted as before.
    receivables: { outstanding: money(shopOwing.total), shops: shopOwing.shops, invoices: receivables._count + shopOwing.openIncreases },
    payables: { outstanding: money(supplierOwing.total), suppliers: supplierOwing.suppliers, purchases: payables._count + supplierOwing.openOpenings },
    netPosition: money(shopOwing.total.minus(supplierOwing.total)),
    cash: {
      collectionsMonth: money(dec(collections._sum.amount)),
      supplierPaymentsMonth: money(dec(supplierPayments._sum.amount)),
      expensesMonth: money(dec(expenses._sum.amount)),
      balance: money(cashIn.minus(cashOut)),
    },
    counts: { activeShops, activeSuppliers, lowStockProducts: lowStock.total },
    hasTransactions: anyDocument.some((count) => count > 0),
  };
});

// ------------------------------------------------------------ low stock ---

export type LowStockProduct = {
  id: string;
  nameEn: string;
  nameSi: string | null;
  sku: string | null;
  unit: string;
  available: string;
  minimum: string;
};

/**
 * Active products whose available stock (sum of remaining quantity in ACTIVE
 * batches, FR-PROD-16) is at or below their minimum (SRS 8.1). Products with
 * no stock at all are included (they are at or below any threshold).
 */
async function queryLowStock(limit: number): Promise<{ total: number; items: LowStockProduct[] }> {
  const rows = await prisma.$queryRaw<
    {
      id: string;
      name_en: string;
      name_si: string | null;
      sku: string | null;
      unit: string;
      available: DecimalValue;
      minimum: DecimalValue;
      total: number;
    }[]
  >`
    WITH stock AS (
      SELECT p.id, p.product_name_en AS name_en, p.product_name_si AS name_si, p.sku,
             u.symbol AS unit, p.minimum_stock AS minimum,
             COALESCE(SUM(b.remaining_quantity) FILTER (WHERE b.status = 'ACTIVE'), 0) AS available
      FROM ${sqlTable("products")} p
      JOIN ${sqlTable("units")} u ON u.id = p.unit_id
      LEFT JOIN ${sqlTable("stock_batches")} b ON b.product_id = p.id
      WHERE p.is_active
      GROUP BY p.id, u.symbol
    )
    SELECT id, name_en, name_si, sku, unit, available, minimum, (COUNT(*) OVER ())::int AS total
    FROM stock
    WHERE available <= minimum
    ORDER BY available - minimum ASC, name_en ASC
    LIMIT ${Math.max(limit, 1)}`;

  return {
    total: rows[0]?.total ?? 0,
    items: limit === 0 ? [] : rows.map((row) => ({
      id: row.id,
      nameEn: row.name_en,
      nameSi: row.name_si,
      sku: row.sku,
      unit: row.unit,
      available: row.available.toString(),
      minimum: row.minimum.toString(),
    })),
  };
}

export async function getLowStockProducts(limit = 6) {
  await verifySession();
  return queryLowStock(limit);
}

// --------------------------------------------------------- recent lists ---

export type RecentSale = {
  id: string;
  invoiceNumber: string;
  shopName: string;
  date: string;
  total: string;
  outstanding: string;
  paymentStatus: PaymentStatus;
  /** T134: an order not yet delivered (a sale, not owed yet). */
  pending: boolean;
};

export async function getRecentSales(limit = 5): Promise<RecentSale[]> {
  await verifySession();
  const rows = await prisma.delivery.findMany({
    where: { status: RecordStatus.POSTED, fulfilmentStatus: FulfilmentStatus.DELIVERED },
    orderBy: [{ deliveryDate: "desc" }, { createdAt: "desc" }],
    take: limit,
    select: {
      id: true,
      invoiceNumber: true,
      shopNameSnapshot: true,
      deliveryDate: true,
      totalAmount: true,
      paidAmount: true,
      adjustedAmount: true,
      paymentStatus: true,
      fulfilmentStatus: true,
    },
  });
  return rows.map((row) => ({
    id: row.id,
    invoiceNumber: row.invoiceNumber,
    shopName: row.shopNameSnapshot,
    date: fromDbDate(row.deliveryDate),
    total: money(row.totalAmount),
    outstanding: row.fulfilmentStatus === "PENDING_DELIVERY" ? money(ZERO) : money(row.totalAmount.minus(row.paidAmount).minus(row.adjustedAmount)),
    paymentStatus: row.paymentStatus,
    pending: row.fulfilmentStatus === "PENDING_DELIVERY",
  }));
}

/** Committed purchases only (drafts and cancelled purchases are excluded). */
export type RecentPurchase = {
  id: string;
  purchaseNumber: string;
  supplierName: string;
  date: string;
  total: string;
  lines: number;
  paymentStatus: PaymentStatus;
};

export async function getRecentPurchases(limit = 5): Promise<RecentPurchase[]> {
  await verifySession();
  const rows = await prisma.purchase.findMany({
    where: { status: committedPurchase },
    orderBy: [{ purchaseDate: "desc" }, { createdAt: "desc" }],
    take: limit,
    select: {
      id: true,
      purchaseNumber: true,
      purchaseDate: true,
      totalAmount: true,
      paymentStatus: true,
      supplier: { select: { name: true } },
      _count: { select: { lines: true } },
    },
  });
  return rows.map((row) => ({
    id: row.id,
    purchaseNumber: row.purchaseNumber,
    supplierName: row.supplier.name,
    date: fromDbDate(row.purchaseDate),
    total: money(row.totalAmount),
    lines: row._count.lines,
    paymentStatus: row.paymentStatus,
  }));
}

export type RecentDelivery = {
  id: string;
  invoiceNumber: string;
  shopName: string;
  date: string;
  lines: number;
  status: RecordStatus;
  recordedAt: string;
};

/** Latest recorded deliveries, including voided ones (marked as such). */
export async function getRecentDeliveries(limit = 5): Promise<RecentDelivery[]> {
  await verifySession();
  const rows = await prisma.delivery.findMany({
    orderBy: { createdAt: "desc" },
    take: limit,
    select: {
      id: true,
      invoiceNumber: true,
      shopNameSnapshot: true,
      deliveryDate: true,
      status: true,
      createdAt: true,
      _count: { select: { lines: { where: { replacedAt: null } } } }, // the current revision's lines
    },
  });
  return rows.map((row) => ({
    id: row.id,
    invoiceNumber: row.invoiceNumber,
    shopName: row.shopNameSnapshot,
    date: fromDbDate(row.deliveryDate),
    lines: row._count.lines,
    status: row.status,
    recordedAt: row.createdAt.toISOString(),
  }));
}

// ------------------------------------------------------- monthly series ---

export type MonthlyPoint = { month: string; value: number; amount: string };
export type MonthlySeries = { sales: MonthlyPoint[]; purchases: MonthlyPoint[]; currency: string };

/** Posted sales and purchases per calendar month, last 12 months incl. current. */
export const getMonthlySeries = cache(async (): Promise<MonthlySeries> => {
  await verifySession();
  const period = await getDashboardPeriod();
  const months = trailingMonthKeys(period.today, 12);
  const range = { gte: toDbDate(`${months[0]}-01`), lte: toDbDate(period.today) };

  const [salesByDay, purchasesByDay] = await Promise.all([
    prisma.delivery.groupBy({
      by: ["deliveryDate"],
      where: { status: RecordStatus.POSTED, fulfilmentStatus: FulfilmentStatus.DELIVERED, deliveryDate: range },
      _sum: { totalAmount: true },
    }),
    prisma.purchase.groupBy({
      by: ["purchaseDate"],
      where: { status: committedPurchase, purchaseDate: range },
      _sum: { totalAmount: true },
    }),
  ]);

  const bucket = (rows: { date: Date; amount: DecimalValue | null }[]): MonthlyPoint[] => {
    const totals = new Map(months.map((month) => [month, ZERO]));
    for (const row of rows) {
      const key = fromDbDate(row.date).slice(0, 7);
      const current = totals.get(key);
      if (current) totals.set(key, current.plus(dec(row.amount)));
    }
    // `value` is for drawing bar heights only; `amount` is the exact figure.
    return months.map((month) => {
      const total = totals.get(month) ?? ZERO;
      return { month, value: total.toNumber(), amount: money(total) };
    });
  };

  return {
    sales: bucket(salesByDay.map((row) => ({ date: row.deliveryDate, amount: row._sum.totalAmount }))),
    purchases: bucket(purchasesByDay.map((row) => ({ date: row.purchaseDate, amount: row._sum.totalAmount }))),
    currency: period.currency,
  };
});
