import "server-only";

import { verifySession } from "@/lib/auth/dal";
import { getBusinessContext } from "@/lib/business-context";
import { sqlTable } from "@/lib/db/sql";
import { Prisma } from "@/lib/generated/prisma/client";
import type { BalanceDirection, CashbookEntryType, PaymentMethod, PaymentStatus, RecordStatus, ShopAdjustmentType } from "@/lib/generated/prisma/enums";
import { PAGE_SIZE, type RawSearchParams, first } from "@/lib/list-params";
import { prisma } from "@/lib/prisma";
import { calendarDateIn, fromDbDate, toDbDate, isCalendarDay } from "@/lib/time";
import { type OpenItem, type StatementEvent, buildStatement, sortItems } from "./rules";
import { METHODS } from "./validation";

/**
 * Finance queries. Every export verifies the session. Balances are always
 * computed from the records (invoices, payments, adjustments, purchases);
 * nothing is read from a separately maintained total.
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ZERO = new Prisma.Decimal(0);
const dec = (v: unknown) => new Prisma.Decimal(v === null || v === undefined ? 0 : String(v));
const m2 = (v: unknown) => dec(v).toFixed(2);

export const idParam = (raw: RawSearchParams, key: string) => (UUID_RE.test(first(raw, key)) ? first(raw, key) : "");
export const dayParam = (raw: RawSearchParams, key: string) => (isCalendarDay(first(raw, key)) ? first(raw, key) : "");
export const searchParam = (raw: RawSearchParams) => first(raw, "q").normalize("NFC").trim().slice(0, 100);
export const pageParam = (raw: RawSearchParams) => Math.min(Math.max(Number.parseInt(first(raw, "page"), 10) || 1, 1), 10_000);
export const methodParam = (raw: RawSearchParams) => (METHODS.includes(first(raw, "method") as PaymentMethod) ? (first(raw, "method") as PaymentMethod) : "");

async function today() {
  const { timezone } = await getBusinessContext();
  return calendarDateIn(timezone);
}

/** Default report/overview period: this month to today. */
export async function periodOf(raw: RawSearchParams) {
  const t = await today();
  const from = dayParam(raw, "from") || `${t.slice(0, 7)}-01`;
  const to = dayParam(raw, "to") || t;
  return from <= to ? { from, to, today: t } : { from: to, to: from, today: t };
}

// ================================================================ shops ===

export type ShopBalance = {
  id: string;
  name: string;
  city: string | null;
  isActive: boolean;
  invoiced: string;
  paid: string;
  /** Balance increases, the opening balance included. */
  increases: string;
  /** The opening balance in force (T124), part of increases. */
  opening: string;
  reductions: string;
  outstanding: string;
  openItems: number;
  invoices: number;
  lastPayment: string | null;
};

type BalanceRow = {
  id: string;
  name: string;
  city: string | null;
  is_active: boolean;
  invoiced: unknown;
  paid: unknown;
  increases: unknown;
  opening: unknown;
  reductions: unknown;
  outstanding: unknown;
  open_items: number;
  invoices: number;
  last_payment: Date | null;
  total_count?: number;
};

/** Per-shop figures, all from records: outstanding = invoices - payments + increases - reductions. */
function balanceSql(where: Prisma.Sql, order: Prisma.Sql, limit: Prisma.Sql) {
  const D = sqlTable("deliveries");
  const A = sqlTable("shop_balance_adjustments");
  const P = sqlTable("customer_payments");
  return Prisma.sql`
    WITH inv AS (
      SELECT shop_id, SUM(total_amount) AS invoiced, SUM(total_amount - paid_amount - adjusted_amount) AS outstanding,
             COUNT(*) FILTER (WHERE payment_status <> 'PAID') AS open_items, COUNT(*) AS invoices
      FROM ${D} WHERE status = 'POSTED' GROUP BY shop_id),
    adj AS (
      SELECT a.shop_id,
             SUM(a.amount) FILTER (WHERE a.direction = 'INCREASE') AS increases,
             SUM(a.amount) FILTER (WHERE a.type = 'OPENING_BALANCE') AS opening,
             SUM(a.amount) FILTER (WHERE a.direction = 'REDUCTION') AS reductions,
             SUM(a.amount - a.paid_amount - a.adjusted_amount) FILTER (WHERE a.direction = 'INCREASE') AS outstanding,
             COUNT(*) FILTER (WHERE a.direction = 'INCREASE' AND a.payment_status <> 'PAID') AS open_items
      FROM ${A} a
      WHERE a.type <> 'REVERSAL' AND NOT EXISTS (SELECT 1 FROM ${A} r WHERE r.reversal_of_id = a.id)
      GROUP BY a.shop_id),
    pay AS (SELECT shop_id, SUM(amount) AS paid, MAX(payment_date) AS last_payment FROM ${P} WHERE status = 'POSTED' GROUP BY shop_id),
    b AS (
      SELECT s.id, s.name, s.city, s.is_active, s.owner_name, s.phone,
             COALESCE(inv.invoiced, 0) AS invoiced, COALESCE(pay.paid, 0) AS paid,
             COALESCE(adj.increases, 0) AS increases, COALESCE(adj.opening, 0) AS opening, COALESCE(adj.reductions, 0) AS reductions,
             COALESCE(inv.outstanding, 0) + COALESCE(adj.outstanding, 0) AS outstanding,
             (COALESCE(inv.open_items, 0) + COALESCE(adj.open_items, 0))::int AS open_items,
             COALESCE(inv.invoices, 0)::int AS invoices, pay.last_payment
      FROM ${sqlTable("shops")} s
      LEFT JOIN inv ON inv.shop_id = s.id LEFT JOIN adj ON adj.shop_id = s.id LEFT JOIN pay ON pay.shop_id = s.id)
    SELECT *, (count(*) OVER ())::int AS total_count FROM b WHERE ${where} ORDER BY ${order} ${limit}`;
}

const toBalance = (r: BalanceRow): ShopBalance => ({
  id: r.id,
  name: r.name,
  city: r.city,
  isActive: r.is_active,
  invoiced: m2(r.invoiced),
  paid: m2(r.paid),
  increases: m2(r.increases),
  opening: m2(r.opening),
  reductions: m2(r.reductions),
  outstanding: m2(r.outstanding),
  openItems: r.open_items,
  invoices: r.invoices,
  lastPayment: r.last_payment ? fromDbDate(r.last_payment) : null,
});

/** Balances for some shops (or all), for lists and pages elsewhere in the app. */
export async function shopBalances(shopIds?: string[]): Promise<Map<string, ShopBalance>> {
  if (shopIds && shopIds.length === 0) return new Map();
  const where = shopIds ? Prisma.sql`id = ANY(${shopIds}::uuid[])` : Prisma.sql`TRUE`;
  const rows = await prisma.$queryRaw<BalanceRow[]>(balanceSql(where, Prisma.sql`name`, Prisma.empty));
  return new Map(rows.map((r) => [r.id, toBalance(r)]));
}

export type ReceivablesParams = { q: string; status: "" | "outstanding" | "settled"; sort: "outstanding" | "name" | "last"; page: number };

export function parseReceivablesParams(raw: RawSearchParams): ReceivablesParams {
  const status = first(raw, "status");
  const sort = first(raw, "sort");
  return {
    q: searchParam(raw),
    status: status === "outstanding" || status === "settled" ? status : "",
    sort: sort === "name" || sort === "last" ? sort : "outstanding",
    page: pageParam(raw),
  };
}

export async function listReceivables(params: ReceivablesParams) {
  await verifySession();
  const conds: Prisma.Sql[] = [Prisma.sql`(invoices > 0 OR increases > 0 OR is_active)`];
  if (params.q) {
    const like = `%${params.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    conds.push(Prisma.sql`(name ILIKE ${like} OR city ILIKE ${like} OR owner_name ILIKE ${like} OR phone ILIKE ${like})`);
  }
  if (params.status === "outstanding") conds.push(Prisma.sql`outstanding > 0`);
  if (params.status === "settled") conds.push(Prisma.sql`outstanding = 0`);
  const order =
    params.sort === "name" ? Prisma.sql`name ASC` : params.sort === "last" ? Prisma.sql`last_payment DESC NULLS LAST, name` : Prisma.sql`outstanding DESC, name ASC`;
  const offset = (params.page - 1) * PAGE_SIZE;
  const rows = await prisma.$queryRaw<BalanceRow[]>(balanceSql(Prisma.join(conds, " AND "), order, Prisma.sql`LIMIT ${PAGE_SIZE} OFFSET ${offset}`));
  const total = rows[0]?.total_count ?? 0;
  const totals = await prisma.$queryRaw<{ outstanding: unknown; shops: number }[]>(
    Prisma.sql`SELECT COALESCE(SUM(outstanding), 0) AS outstanding, (COUNT(*) FILTER (WHERE outstanding > 0))::int AS shops FROM (${balanceSql(Prisma.sql`TRUE`, Prisma.sql`name`, Prisma.empty)}) x`,
  );
  return { rows: rows.map(toBalance), total, pageCount: Math.max(1, Math.ceil(total / PAGE_SIZE)), totalOutstanding: m2(totals[0]?.outstanding), shopsOwing: totals[0]?.shops ?? 0 };
}

/** Open receivable items of a shop (invoices and balance increases), oldest first. */
export async function openShopItems(shopId: string): Promise<OpenItem[]> {
  const [invoices, increases] = await Promise.all([
    prisma.delivery.findMany({
      where: { shopId, status: "POSTED", paymentStatus: { not: "PAID" } },
      select: { id: true, invoiceNumber: true, deliveryDate: true, createdAt: true, totalAmount: true, paidAmount: true, adjustedAmount: true },
    }),
    prisma.shopBalanceAdjustment.findMany({
      where: { shopId, direction: "INCREASE", type: { not: "REVERSAL" }, reversedBy: { is: null }, paymentStatus: { not: "PAID" } },
      select: { id: true, adjustmentNumber: true, adjustmentDate: true, createdAt: true, amount: true, paidAmount: true, adjustedAmount: true, type: true },
    }),
  ]);
  return sortItems([
    ...invoices.map((d) => ({
      kind: "invoice" as const,
      id: d.id,
      number: d.invoiceNumber,
      day: fromDbDate(d.deliveryDate),
      createdAt: d.createdAt.toISOString(),
      amount: d.totalAmount.toFixed(2),
      outstanding: d.totalAmount.minus(d.paidAmount).minus(d.adjustedAmount).toFixed(2),
    })),
    ...increases.map((a) => ({
      kind: "increase" as const,
      id: a.id,
      number: a.adjustmentNumber,
      day: fromDbDate(a.adjustmentDate),
      createdAt: a.createdAt.toISOString(),
      amount: a.amount.toFixed(2),
      outstanding: a.amount.minus(a.paidAmount).minus(a.adjustedAmount).toFixed(2),
      opening: a.type === "OPENING_BALANCE",
    })),
  ]);
}

/** A shop's opening balance in force (T124), with what has been paid or reduced against it. */
export async function getShopOpening(shopId: string) {
  await verifySession();
  if (!UUID_RE.test(shopId)) return null;
  const a = await prisma.shopBalanceAdjustment.findFirst({
    where: { shopId, type: "OPENING_BALANCE", reversedBy: { is: null } },
    orderBy: { createdAt: "desc" },
    select: { id: true, adjustmentNumber: true, adjustmentDate: true, amount: true, paidAmount: true, adjustedAmount: true, paymentStatus: true, notes: true },
  });
  if (!a) return null;
  return {
    id: a.id,
    number: a.adjustmentNumber,
    date: fromDbDate(a.adjustmentDate),
    amount: a.amount.toFixed(2),
    paid: a.paidAmount.toFixed(2),
    reduced: a.adjustedAmount.toFixed(2),
    outstanding: a.amount.minus(a.paidAmount).minus(a.adjustedAmount).toFixed(2),
    paymentStatus: a.paymentStatus,
    note: a.notes,
  };
}
export type ShopOpening = NonNullable<Awaited<ReturnType<typeof getShopOpening>>>;

const SHOP_INFO = { id: true, name: true, ownerName: true, phone: true, address: true, city: true, isActive: true } as const;

export async function getShopForFinance(shopId: string) {
  await verifySession();
  if (!UUID_RE.test(shopId)) return null;
  const shop = await prisma.shop.findUnique({ where: { id: shopId }, select: SHOP_INFO });
  if (!shop) return null;
  const [balance, items] = await Promise.all([shopBalances([shopId]), openShopItems(shopId)]);
  return { shop, balance: balance.get(shopId)!, items };
}

/** Shops to choose from when recording a payment or adjustment. */
export async function chooseShops(q: string, onlyOwing: boolean) {
  const result = await listReceivables({ q, status: onlyOwing ? "outstanding" : "", sort: onlyOwing ? "outstanding" : "name", page: 1 });
  return result.rows.filter((r) => r.isActive || Number(r.outstanding) > 0);
}

/** The shop account (receivables page for one shop). */
export async function getShopAccount(shopId: string) {
  const base = await getShopForFinance(shopId);
  if (!base) return null;
  const [invoices, payments, adjustments] = await Promise.all([
    prisma.delivery.findMany({
      where: { shopId },
      orderBy: [{ deliveryDate: "desc" }, { createdAt: "desc" }],
      take: 100,
      select: { id: true, invoiceNumber: true, deliveryDate: true, totalAmount: true, paidAmount: true, adjustedAmount: true, paymentStatus: true, status: true },
    }),
    prisma.customerPayment.findMany({
      where: { shopId },
      orderBy: [{ paymentDate: "desc" }, { createdAt: "desc" }],
      take: 100,
      select: {
        id: true,
        receiptNumber: true,
        paymentDate: true,
        amount: true,
        method: true,
        reference: true,
        status: true,
        allocations: { select: { amount: true, delivery: { select: { invoiceNumber: true } }, balanceAdjustment: { select: { adjustmentNumber: true } } } },
      },
    }),
    listAdjustmentRows({ shopId, take: 100 }),
  ]);
  return {
    ...base,
    invoices: invoices.map((d) => ({
      id: d.id,
      number: d.invoiceNumber,
      date: fromDbDate(d.deliveryDate),
      total: d.totalAmount.toFixed(2),
      paid: d.paidAmount.toFixed(2),
      adjusted: d.adjustedAmount.toFixed(2),
      outstanding: d.status === "VOIDED" ? "0.00" : d.totalAmount.minus(d.paidAmount).minus(d.adjustedAmount).toFixed(2),
      paymentStatus: d.paymentStatus,
      status: d.status,
    })),
    payments: payments.map((p) => ({
      id: p.id,
      number: p.receiptNumber,
      date: fromDbDate(p.paymentDate),
      amount: p.amount.toFixed(2),
      method: p.method,
      reference: p.reference,
      status: p.status,
      items: p.allocations.map((a) => `${a.delivery?.invoiceNumber ?? a.balanceAdjustment?.adjustmentNumber} (${a.amount.toFixed(2)})`),
    })),
    adjustments,
  };
}

/** Statement events for a shop: posted invoices (+), posted payments (-), every adjustment (±, reversals included). */
export async function getShopStatement(shopId: string, from: string, to: string) {
  await verifySession();
  if (!UUID_RE.test(shopId)) return null;
  const shop = await prisma.shop.findUnique({ where: { id: shopId }, select: SHOP_INFO });
  if (!shop) return null;
  const [invoices, payments, adjustments, business] = await Promise.all([
    prisma.delivery.findMany({ where: { shopId, status: "POSTED" }, select: { id: true, invoiceNumber: true, deliveryDate: true, createdAt: true, totalAmount: true } }),
    prisma.customerPayment.findMany({
      where: { shopId, status: "POSTED" },
      select: { id: true, receiptNumber: true, paymentDate: true, createdAt: true, amount: true, method: true, reference: true },
    }),
    prisma.shopBalanceAdjustment.findMany({
      where: { shopId },
      select: { id: true, adjustmentNumber: true, adjustmentDate: true, createdAt: true, amount: true, direction: true, type: true, reason: true },
    }),
    getBusinessContext(),
  ]);
  const { ADJUSTMENT_TYPE_LABEL, PAYMENT_METHOD_LABEL } = await import("./rules");
  const events: StatementEvent[] = [
    ...invoices.map((d) => ({ day: fromDbDate(d.deliveryDate), at: d.createdAt.toISOString(), kind: "INVOICE" as const, reference: d.invoiceNumber, description: "Invoice (delivery)", href: `/deliveries/${d.id}`, change: d.totalAmount.toFixed(2) })),
    ...payments.map((p) => ({
      day: fromDbDate(p.paymentDate),
      at: p.createdAt.toISOString(),
      kind: "PAYMENT" as const,
      reference: p.receiptNumber,
      description: `Payment received · ${PAYMENT_METHOD_LABEL[p.method]}${p.reference ? ` · ${p.reference}` : ""}`,
      href: `/payments/received/${p.id}`,
      change: p.amount.negated().toFixed(2),
    })),
    ...adjustments.map((a) => ({
      day: fromDbDate(a.adjustmentDate),
      at: a.createdAt.toISOString(),
      kind: a.direction === "INCREASE" ? ("INCREASE" as const) : ("REDUCTION" as const),
      reference: a.adjustmentNumber,
      description:
        a.type === "OPENING_BALANCE"
          ? "Opening balance owed before the ERP"
          : `${ADJUSTMENT_TYPE_LABEL[a.type]} (${a.direction === "INCREASE" ? "balance increase" : "balance reduction"}): ${a.reason}`,
      href: `/payments/adjustments/${a.id}`,
      change: (a.direction === "INCREASE" ? a.amount : a.amount.negated()).toFixed(2),
    })),
  ];
  return { shop, from, to, currency: business.currency, businessName: business.businessName ?? "Retail Distribution", ...buildStatement(events, from, to) };
}

// ======================================================= shop payments ===

export type PaymentListParams = { q: string; shop: string; supplier: string; method: PaymentMethod | ""; status: RecordStatus | ""; from: string; to: string; page: number };

export function parsePaymentListParams(raw: RawSearchParams): PaymentListParams {
  const status = first(raw, "status");
  return {
    q: searchParam(raw),
    shop: idParam(raw, "shop"),
    supplier: idParam(raw, "supplier"),
    method: methodParam(raw),
    status: status === "POSTED" || status === "VOIDED" ? status : "",
    from: dayParam(raw, "from"),
    to: dayParam(raw, "to"),
    page: pageParam(raw),
  };
}

export async function listShopPayments(params: PaymentListParams, take: number | null = PAGE_SIZE) {
  await verifySession();
  const and: Prisma.CustomerPaymentWhereInput[] = [];
  if (params.q) {
    and.push({
      OR: [
        { receiptNumber: { contains: params.q, mode: "insensitive" } },
        { reference: { contains: params.q, mode: "insensitive" } },
        { shop: { name: { contains: params.q, mode: "insensitive" } } },
        { allocations: { some: { delivery: { invoiceNumber: { contains: params.q, mode: "insensitive" } } } } },
      ],
    });
  }
  if (params.shop) and.push({ shopId: params.shop });
  if (params.method) and.push({ method: params.method });
  if (params.status) and.push({ status: params.status });
  if (params.from) and.push({ paymentDate: { gte: toDbDate(params.from) } });
  if (params.to) and.push({ paymentDate: { lte: toDbDate(params.to) } });
  const where: Prisma.CustomerPaymentWhereInput = { AND: and };
  const [total, sum] = await Promise.all([
    prisma.customerPayment.count({ where }),
    prisma.customerPayment.aggregate({ where: { AND: [...and, { status: "POSTED" }] }, _sum: { amount: true } }),
  ]);
  const pageCount = take ? Math.max(1, Math.ceil(total / take)) : 1;
  const page = Math.min(params.page, pageCount);
  const rows = await prisma.customerPayment.findMany({
    where,
    orderBy: [{ paymentDate: "desc" }, { createdAt: "desc" }],
    skip: take ? (page - 1) * take : 0,
    take: take ?? 2000,
    select: {
      id: true,
      receiptNumber: true,
      paymentDate: true,
      createdAt: true,
      amount: true,
      method: true,
      reference: true,
      notes: true,
      status: true,
      shop: { select: { id: true, name: true } },
      allocations: { select: { delivery: { select: { invoiceNumber: true } }, balanceAdjustment: { select: { adjustmentNumber: true } } } },
    },
  });
  return {
    rows: rows.map((p) => ({
      id: p.id,
      number: p.receiptNumber,
      date: fromDbDate(p.paymentDate),
      createdAt: p.createdAt.toISOString(),
      amount: p.amount.toFixed(2),
      method: p.method,
      reference: p.reference,
      notes: p.notes,
      status: p.status,
      shop: p.shop,
      items: p.allocations.map((a) => a.delivery?.invoiceNumber ?? a.balanceAdjustment?.adjustmentNumber ?? ""),
    })),
    total,
    pageCount,
    page,
    sum: (sum._sum.amount ?? ZERO).toFixed(2),
  };
}

export async function getShopPayment(id: string) {
  await verifySession();
  if (!UUID_RE.test(id)) return null;
  const p = await prisma.customerPayment.findUnique({
    where: { id },
    select: {
      id: true,
      receiptNumber: true,
      paymentDate: true,
      createdAt: true,
      amount: true,
      method: true,
      reference: true,
      notes: true,
      status: true,
      voidedAt: true,
      voidReason: true,
      createdBy: { select: { name: true } },
      voidedBy: { select: { name: true } },
      shop: { select: SHOP_INFO },
      cashbookEntry: { select: { id: true, reversedBy: { select: { id: true } } } },
      replaces: { select: { id: true, receiptNumber: true } },
      replacedBy: { select: { id: true, receiptNumber: true } },
      allocations: {
        select: {
          amount: true,
          delivery: { select: { id: true, invoiceNumber: true, deliveryDate: true, totalAmount: true, paidAmount: true, adjustedAmount: true, status: true } },
          balanceAdjustment: { select: { id: true, adjustmentNumber: true, adjustmentDate: true, amount: true, paidAmount: true, adjustedAmount: true, type: true } },
        },
      },
    },
  });
  if (!p) return null;
  const [balance, business] = await Promise.all([shopBalances([p.shop.id]), getBusinessContext()]);
  return {
    id: p.id,
    number: p.receiptNumber,
    date: fromDbDate(p.paymentDate),
    createdAt: p.createdAt.toISOString(),
    createdBy: p.createdBy.name,
    amount: p.amount.toFixed(2),
    method: p.method,
    reference: p.reference,
    notes: p.notes,
    status: p.status,
    voided: p.voidedAt ? { at: p.voidedAt.toISOString(), by: p.voidedBy?.name ?? "", reason: p.voidReason ?? "" } : null,
    /** T129: the receipt this one replaces / the one that replaced it (an invoice edited below what was paid). */
    replaces: p.replaces ? { id: p.replaces.id, number: p.replaces.receiptNumber } : null,
    replacedBy: p.replacedBy ? { id: p.replacedBy.id, number: p.replacedBy.receiptNumber } : null,
    shop: p.shop,
    shopOutstanding: balance.get(p.shop.id)?.outstanding ?? "0.00",
    items: p.allocations.map((a) =>
      a.delivery
        ? {
            kind: "invoice" as const,
            id: a.delivery.id,
            number: a.delivery.invoiceNumber,
            date: fromDbDate(a.delivery.deliveryDate),
            total: a.delivery.totalAmount.toFixed(2),
            applied: a.amount.toFixed(2),
            outstanding: a.delivery.status === "VOIDED" ? "0.00" : a.delivery.totalAmount.minus(a.delivery.paidAmount).minus(a.delivery.adjustedAmount).toFixed(2),
            opening: false,
          }
        : {
            kind: "increase" as const,
            id: a.balanceAdjustment!.id,
            number: a.balanceAdjustment!.adjustmentNumber,
            date: fromDbDate(a.balanceAdjustment!.adjustmentDate),
            total: a.balanceAdjustment!.amount.toFixed(2),
            applied: a.amount.toFixed(2),
            outstanding: a.balanceAdjustment!.amount.minus(a.balanceAdjustment!.paidAmount).minus(a.balanceAdjustment!.adjustedAmount).toFixed(2),
            opening: a.balanceAdjustment!.type === "OPENING_BALANCE",
          },
    ),
    cashbook: p.cashbookEntry ? { id: p.cashbookEntry.id, reversed: Boolean(p.cashbookEntry.reversedBy) } : null,
    business,
  };
}

// ========================================================== adjustments ===

export type AdjustmentListParams = { q: string; shop: string; type: ShopAdjustmentType | ""; direction: BalanceDirection | ""; from: string; to: string; page: number };

const ADJ_TYPES: ShopAdjustmentType[] = ["DISCOUNT", "BAD_DEBT_WRITE_OFF", "CORRECTION", "OTHER", "REVERSAL", "OPENING_BALANCE"];

export function parseAdjustmentListParams(raw: RawSearchParams): AdjustmentListParams {
  const type = first(raw, "type") as ShopAdjustmentType;
  const direction = first(raw, "direction");
  return {
    q: searchParam(raw),
    shop: idParam(raw, "shop"),
    type: ADJ_TYPES.includes(type) ? type : "",
    direction: direction === "INCREASE" || direction === "REDUCTION" ? direction : "",
    from: dayParam(raw, "from"),
    to: dayParam(raw, "to"),
    page: pageParam(raw),
  };
}

const ADJ_SELECT = {
  id: true,
  adjustmentNumber: true,
  adjustmentDate: true,
  createdAt: true,
  shopId: true,
  shopNameSnapshot: true,
  direction: true,
  type: true,
  amount: true,
  balanceBefore: true,
  balanceAfter: true,
  reason: true,
  notes: true,
  paidAmount: true,
  adjustedAmount: true,
  paymentStatus: true,
  createdBy: { select: { name: true } },
  reversalOf: { select: { id: true, adjustmentNumber: true, type: true } },
  reversedBy: { select: { id: true, adjustmentNumber: true } },
} satisfies Prisma.ShopBalanceAdjustmentSelect;

type AdjRecord = Prisma.ShopBalanceAdjustmentGetPayload<{ select: typeof ADJ_SELECT }>;

const toAdjustmentRow = (a: AdjRecord) => ({
  id: a.id,
  number: a.adjustmentNumber,
  date: fromDbDate(a.adjustmentDate),
  createdAt: a.createdAt.toISOString(),
  shop: { id: a.shopId, name: a.shopNameSnapshot },
  direction: a.direction,
  type: a.type,
  originalType: a.reversalOf?.type ?? null,
  amount: a.amount.toFixed(2),
  before: a.balanceBefore.toFixed(2),
  after: a.balanceAfter.toFixed(2),
  reason: a.reason,
  notes: a.notes,
  by: a.createdBy.name,
  reversalOf: a.reversalOf ? { id: a.reversalOf.id, number: a.reversalOf.adjustmentNumber } : null,
  reversedBy: a.reversedBy ? { id: a.reversedBy.id, number: a.reversedBy.adjustmentNumber } : null,
  itemOutstanding: a.direction === "INCREASE" && a.type !== "REVERSAL" && !a.reversedBy ? a.amount.minus(a.paidAmount).minus(a.adjustedAmount).toFixed(2) : null,
});
export type AdjustmentRow = ReturnType<typeof toAdjustmentRow>;

function adjustmentWhere(params: Partial<AdjustmentListParams> & { shopId?: string }): Prisma.ShopBalanceAdjustmentWhereInput {
  const and: Prisma.ShopBalanceAdjustmentWhereInput[] = [];
  if (params.q) {
    and.push({
      OR: [
        { adjustmentNumber: { contains: params.q, mode: "insensitive" } },
        { shopNameSnapshot: { contains: params.q, mode: "insensitive" } },
        { reason: { contains: params.q, mode: "insensitive" } },
      ],
    });
  }
  const shop = params.shopId ?? params.shop;
  if (shop) and.push({ shopId: shop });
  if (params.type) and.push({ type: params.type });
  if (params.direction) and.push({ direction: params.direction });
  if (params.from) and.push({ adjustmentDate: { gte: toDbDate(params.from) } });
  if (params.to) and.push({ adjustmentDate: { lte: toDbDate(params.to) } });
  return { AND: and };
}

async function listAdjustmentRows(input: { shopId: string; take: number }) {
  const rows = await prisma.shopBalanceAdjustment.findMany({ where: { shopId: input.shopId }, orderBy: [{ adjustmentDate: "desc" }, { createdAt: "desc" }], take: input.take, select: ADJ_SELECT });
  return rows.map(toAdjustmentRow);
}

export async function listShopAdjustments(params: AdjustmentListParams, take: number | null = PAGE_SIZE) {
  await verifySession();
  const where = adjustmentWhere(params);
  const total = await prisma.shopBalanceAdjustment.count({ where });
  const pageCount = take ? Math.max(1, Math.ceil(total / take)) : 1;
  const page = Math.min(params.page, pageCount);
  const rows = await prisma.shopBalanceAdjustment.findMany({
    where,
    orderBy: [{ adjustmentDate: "desc" }, { createdAt: "desc" }],
    skip: take ? (page - 1) * take : 0,
    take: take ?? 2000,
    select: ADJ_SELECT,
  });
  return { rows: rows.map(toAdjustmentRow), total, pageCount, page };
}

export async function getShopAdjustment(id: string) {
  await verifySession();
  if (!UUID_RE.test(id)) return null;
  const a = await prisma.shopBalanceAdjustment.findUnique({
    where: { id },
    select: {
      ...ADJ_SELECT,
      allocations: { select: { amount: true, delivery: { select: { id: true, invoiceNumber: true } }, itemAdjustment: { select: { id: true, adjustmentNumber: true } } } },
      payments: { where: { payment: { status: "POSTED" } }, select: { amount: true, payment: { select: { id: true, receiptNumber: true } } } },
      credits: { where: { adjustment: { reversedBy: { is: null } } }, select: { amount: true, adjustment: { select: { id: true, adjustmentNumber: true } } } },
    },
  });
  if (!a) return null;
  const business = await getBusinessContext();
  return {
    ...toAdjustmentRow(a),
    appliedTo: a.allocations.map((x) => ({
      id: x.delivery?.id ?? x.itemAdjustment!.id,
      number: x.delivery?.invoiceNumber ?? x.itemAdjustment!.adjustmentNumber,
      href: x.delivery ? `/deliveries/${x.delivery.id}` : `/payments/adjustments/${x.itemAdjustment!.id}`,
      amount: x.amount.toFixed(2),
    })),
    settledBy: [
      ...a.payments.map((x) => ({ number: x.payment.receiptNumber, href: `/payments/received/${x.payment.id}`, amount: x.amount.toFixed(2) })),
      ...a.credits.map((x) => ({ number: x.adjustment.adjustmentNumber, href: `/payments/adjustments/${x.adjustment.id}`, amount: x.amount.toFixed(2) })),
    ],
    business,
  };
}

// ============================================================ suppliers ===

export type SupplierBalance = {
  id: string;
  name: string;
  isActive: boolean;
  purchased: string;
  /** Payments plus what was already paid before the ERP (T122). */
  paid: string;
  paidBefore: string;
  /** Supplier credits (GRN shortages, rejections...). */
  adjusted: string;
  /** What was owed before the ERP (T124, posted opening balance) and what of it is still owed. */
  opening: string;
  openingOutstanding: string;
  outstanding: string;
  openPurchases: number;
  /** Ordered or received purchases. */
  purchaseCount: number;
  lastPayment: string | null;
};

type SupplierRow = {
  id: string;
  name: string;
  is_active: boolean;
  purchased: unknown;
  paid: unknown;
  paid_before: unknown;
  adjusted: unknown;
  opening: unknown;
  opening_outstanding: unknown;
  outstanding: unknown;
  open_purchases: number;
  purchase_count: number;
  last_payment: Date | null;
  total_count: number;
};

/**
 * Payable = purchase total - payments - supplier credits, over ordered or received purchases,
 * plus what is still owed of the supplier's opening balance (T124, posted only).
 * "Already paid" before the ERP (T122) is stored as a settlement adjustment: it is shown under
 * Paid (not as a supplier credit); the payable is the same either way. Paid includes payments
 * made against the opening balance.
 */
function supplierSql(where: Prisma.Sql, order: Prisma.Sql, limit: Prisma.Sql) {
  return Prisma.sql`
    WITH pb AS (
      SELECT p.supplier_id, SUM(a.amount) AS paid_before
      FROM ${sqlTable("purchase_adjustments")} a JOIN ${sqlTable("purchases")} p ON p.id = a.purchase_id
      WHERE a.type = 'PAID_BEFORE_SYSTEM' AND a.status = 'POSTED' AND p.status IN ('ORDERED', 'PARTIALLY_RECEIVED', 'RECEIVED')
      GROUP BY p.supplier_id),
    ob AS (
      SELECT supplier_id, SUM(amount) AS opening, SUM(paid_amount) AS opening_paid, SUM(amount - paid_amount) AS opening_outstanding
      FROM ${sqlTable("supplier_opening_balances")} WHERE status = 'POSTED' GROUP BY supplier_id),
    pur AS (
      SELECT supplier_id, SUM(total_amount) AS purchased, SUM(paid_amount) AS paid, SUM(adjusted_amount) AS adjusted,
             SUM(total_amount - paid_amount - adjusted_amount) AS outstanding,
             COUNT(*) FILTER (WHERE payment_status <> 'PAID') AS open_purchases, COUNT(*) AS purchase_count
      FROM ${sqlTable("purchases")} WHERE status IN ('ORDERED', 'PARTIALLY_RECEIVED', 'RECEIVED') GROUP BY supplier_id),
    pay AS (SELECT supplier_id, MAX(payment_date) AS last_payment FROM ${sqlTable("supplier_payments")} WHERE status = 'POSTED' GROUP BY supplier_id),
    b AS (
      SELECT s.id, s.name, s.is_active, s.contact_person, s.phone,
             COALESCE(pur.purchased, 0) AS purchased,
             COALESCE(pur.paid, 0) + COALESCE(pb.paid_before, 0) + COALESCE(ob.opening_paid, 0) AS paid, COALESCE(pb.paid_before, 0) AS paid_before,
             COALESCE(pur.adjusted, 0) - COALESCE(pb.paid_before, 0) AS adjusted,
             COALESCE(ob.opening, 0) AS opening, COALESCE(ob.opening_outstanding, 0) AS opening_outstanding,
             COALESCE(pur.outstanding, 0) + COALESCE(ob.opening_outstanding, 0) AS outstanding,
             COALESCE(pur.open_purchases, 0)::int AS open_purchases, COALESCE(pur.purchase_count, 0)::int AS purchase_count, pay.last_payment
      FROM ${sqlTable("suppliers")} s LEFT JOIN pur ON pur.supplier_id = s.id LEFT JOIN pay ON pay.supplier_id = s.id LEFT JOIN pb ON pb.supplier_id = s.id
      LEFT JOIN ob ON ob.supplier_id = s.id)
    SELECT *, (count(*) OVER ())::int AS total_count FROM b WHERE ${where} ORDER BY ${order} ${limit}`;
}

const toSupplier = (r: SupplierRow): SupplierBalance => ({
  id: r.id,
  name: r.name,
  isActive: r.is_active,
  purchased: m2(r.purchased),
  paid: m2(r.paid),
  paidBefore: m2(r.paid_before),
  adjusted: m2(r.adjusted),
  opening: m2(r.opening),
  openingOutstanding: m2(r.opening_outstanding),
  outstanding: m2(r.outstanding),
  openPurchases: r.open_purchases,
  purchaseCount: r.purchase_count,
  lastPayment: r.last_payment ? fromDbDate(r.last_payment) : null,
});

export async function supplierBalances(ids?: string[]) {
  if (ids && ids.length === 0) return new Map<string, SupplierBalance>();
  const rows = await prisma.$queryRaw<SupplierRow[]>(supplierSql(ids ? Prisma.sql`id = ANY(${ids}::uuid[])` : Prisma.sql`TRUE`, Prisma.sql`name`, Prisma.empty));
  return new Map(rows.map((r) => [r.id, toSupplier(r)]));
}

export async function listPayables(params: ReceivablesParams) {
  await verifySession();
  const conds: Prisma.Sql[] = [Prisma.sql`(purchased > 0 OR opening > 0 OR is_active)`];
  if (params.q) {
    const like = `%${params.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    conds.push(Prisma.sql`(name ILIKE ${like} OR contact_person ILIKE ${like} OR phone ILIKE ${like})`);
  }
  if (params.status === "outstanding") conds.push(Prisma.sql`outstanding > 0`);
  if (params.status === "settled") conds.push(Prisma.sql`outstanding = 0`);
  const order = params.sort === "name" ? Prisma.sql`name ASC` : params.sort === "last" ? Prisma.sql`last_payment DESC NULLS LAST, name` : Prisma.sql`outstanding DESC, name ASC`;
  const rows = await prisma.$queryRaw<SupplierRow[]>(supplierSql(Prisma.join(conds, " AND "), order, Prisma.sql`LIMIT ${PAGE_SIZE} OFFSET ${(params.page - 1) * PAGE_SIZE}`));
  const totals = await prisma.$queryRaw<{ outstanding: unknown; suppliers: number }[]>(
    Prisma.sql`SELECT COALESCE(SUM(outstanding), 0) AS outstanding, (COUNT(*) FILTER (WHERE outstanding > 0))::int AS suppliers FROM (${supplierSql(Prisma.sql`TRUE`, Prisma.sql`name`, Prisma.empty)}) x`,
  );
  const total = rows[0]?.total_count ?? 0;
  return { rows: rows.map(toSupplier), total, pageCount: Math.max(1, Math.ceil(total / PAGE_SIZE)), totalOutstanding: m2(totals[0]?.outstanding), suppliersOwed: totals[0]?.suppliers ?? 0 };
}

export async function getSupplierAccount(supplierId: string) {
  await verifySession();
  if (!UUID_RE.test(supplierId)) return null;
  const supplier = await prisma.supplier.findUnique({ where: { id: supplierId }, select: { id: true, name: true, contactPerson: true, phone: true, address: true, isActive: true } });
  if (!supplier) return null;
  const [balance, purchases, payments, opening] = await Promise.all([
    supplierBalances([supplierId]),
    prisma.purchase.findMany({
      where: { supplierId, status: { in: ["ORDERED", "PARTIALLY_RECEIVED", "RECEIVED"] } },
      orderBy: [{ purchaseDate: "asc" }, { createdAt: "asc" }],
      select: { id: true, purchaseNumber: true, purchaseDate: true, createdAt: true, status: true, totalAmount: true, paidAmount: true, adjustedAmount: true, paymentStatus: true },
    }),
    prisma.supplierPayment.findMany({
      where: { supplierId },
      orderBy: [{ paymentDate: "desc" }, { createdAt: "desc" }],
      take: 100,
      select: {
        id: true,
        paymentNumber: true,
        paymentDate: true,
        amount: true,
        method: true,
        reference: true,
        status: true,
        allocations: { select: { amount: true, purchase: { select: { purchaseNumber: true } }, openingBalance: { select: { balanceNumber: true } } } },
      },
    }),
    getSupplierOpening(supplierId),
  ]);
  return {
    supplier,
    balance: balance.get(supplierId)!,
    purchases: purchases.map((p) => ({
      id: p.id,
      number: p.purchaseNumber,
      date: fromDbDate(p.purchaseDate),
      createdAt: p.createdAt.toISOString(),
      status: p.status,
      total: p.totalAmount.toFixed(2),
      paid: p.paidAmount.toFixed(2),
      adjusted: p.adjustedAmount.toFixed(2),
      outstanding: p.totalAmount.minus(p.paidAmount).minus(p.adjustedAmount).toFixed(2),
      paymentStatus: p.paymentStatus,
    })),
    payments: payments.map((p) => ({
      id: p.id,
      number: p.paymentNumber,
      date: fromDbDate(p.paymentDate),
      amount: p.amount.toFixed(2),
      method: p.method,
      reference: p.reference,
      status: p.status,
      items: p.allocations.map((a) => `${a.purchase?.purchaseNumber ?? `${a.openingBalance?.balanceNumber} opening balance`} (${a.amount.toFixed(2)})`),
    })),
    opening,
  };
}

/** A supplier's opening balance in force (T124) and any voided ones, newest first. */
export async function getSupplierOpening(supplierId: string) {
  await verifySession();
  if (!UUID_RE.test(supplierId)) return { current: null, voided: [] };
  const rows = await prisma.supplierOpeningBalance.findMany({
    where: { supplierId },
    orderBy: { createdAt: "desc" },
    take: 20,
    select: { id: true, balanceNumber: true, balanceDate: true, amount: true, paidAmount: true, paymentStatus: true, notes: true, status: true, voidedAt: true, voidReason: true, voidedBy: { select: { name: true } } },
  });
  const view = (o: (typeof rows)[number]) => ({
    id: o.id,
    number: o.balanceNumber,
    date: fromDbDate(o.balanceDate),
    amount: o.amount.toFixed(2),
    paid: o.paidAmount.toFixed(2),
    outstanding: o.status === "POSTED" ? o.amount.minus(o.paidAmount).toFixed(2) : "0.00",
    paymentStatus: o.paymentStatus,
    note: o.notes,
    status: o.status,
    voided: o.voidedAt ? { at: o.voidedAt.toISOString(), by: o.voidedBy?.name ?? "", reason: o.voidReason ?? "" } : null,
  });
  const current = rows.find((o) => o.status === "POSTED");
  return { current: current ? view(current) : null, voided: rows.filter((o) => o.status === "VOIDED").map(view) };
}
export type SupplierOpening = NonNullable<Awaited<ReturnType<typeof getSupplierOpening>>["current"]>;

export async function chooseSuppliers(q: string) {
  const result = await listPayables({ q, status: "", sort: "outstanding", page: 1 });
  return result.rows.filter((r) => Number(r.outstanding) > 0);
}

export async function listSupplierPayments(params: PaymentListParams, take: number | null = PAGE_SIZE) {
  await verifySession();
  const and: Prisma.SupplierPaymentWhereInput[] = [];
  if (params.q) {
    and.push({
      OR: [
        { paymentNumber: { contains: params.q, mode: "insensitive" } },
        { reference: { contains: params.q, mode: "insensitive" } },
        { supplier: { name: { contains: params.q, mode: "insensitive" } } },
        { allocations: { some: { purchase: { purchaseNumber: { contains: params.q, mode: "insensitive" } } } } },
      ],
    });
  }
  if (params.supplier) and.push({ supplierId: params.supplier });
  if (params.method) and.push({ method: params.method });
  if (params.status) and.push({ status: params.status });
  if (params.from) and.push({ paymentDate: { gte: toDbDate(params.from) } });
  if (params.to) and.push({ paymentDate: { lte: toDbDate(params.to) } });
  const where: Prisma.SupplierPaymentWhereInput = { AND: and };
  const [total, sum] = await Promise.all([
    prisma.supplierPayment.count({ where }),
    prisma.supplierPayment.aggregate({ where: { AND: [...and, { status: "POSTED" }] }, _sum: { amount: true } }),
  ]);
  const pageCount = take ? Math.max(1, Math.ceil(total / take)) : 1;
  const page = Math.min(params.page, pageCount);
  const rows = await prisma.supplierPayment.findMany({
    where,
    orderBy: [{ paymentDate: "desc" }, { createdAt: "desc" }],
    skip: take ? (page - 1) * take : 0,
    take: take ?? 2000,
    select: {
      id: true,
      paymentNumber: true,
      paymentDate: true,
      createdAt: true,
      amount: true,
      method: true,
      reference: true,
      notes: true,
      status: true,
      supplier: { select: { id: true, name: true } },
      allocations: { select: { purchase: { select: { purchaseNumber: true } }, openingBalance: { select: { balanceNumber: true } } } },
    },
  });
  return {
    rows: rows.map((p) => ({
      id: p.id,
      number: p.paymentNumber,
      date: fromDbDate(p.paymentDate),
      createdAt: p.createdAt.toISOString(),
      amount: p.amount.toFixed(2),
      method: p.method,
      reference: p.reference,
      notes: p.notes,
      status: p.status,
      supplier: p.supplier,
      items: p.allocations.map((a) => a.purchase?.purchaseNumber ?? a.openingBalance?.balanceNumber ?? ""),
    })),
    total,
    pageCount,
    page,
    sum: (sum._sum.amount ?? ZERO).toFixed(2),
  };
}

export async function getSupplierPayment(id: string) {
  await verifySession();
  if (!UUID_RE.test(id)) return null;
  const p = await prisma.supplierPayment.findUnique({
    where: { id },
    select: {
      id: true,
      paymentNumber: true,
      paymentDate: true,
      createdAt: true,
      amount: true,
      method: true,
      reference: true,
      notes: true,
      status: true,
      voidedAt: true,
      voidReason: true,
      createdBy: { select: { name: true } },
      voidedBy: { select: { name: true } },
      supplier: { select: { id: true, name: true, contactPerson: true, phone: true, address: true } },
      allocations: {
        select: {
          amount: true,
          purchase: { select: { id: true, purchaseNumber: true, purchaseDate: true, totalAmount: true, paidAmount: true, adjustedAmount: true, supplierInvoiceRef: true } },
          openingBalance: { select: { id: true, balanceNumber: true, balanceDate: true, amount: true, paidAmount: true, status: true } },
        },
      },
    },
  });
  if (!p) return null;
  const business = await getBusinessContext();
  return {
    id: p.id,
    number: p.paymentNumber,
    date: fromDbDate(p.paymentDate),
    createdAt: p.createdAt.toISOString(),
    createdBy: p.createdBy.name,
    amount: p.amount.toFixed(2),
    method: p.method,
    reference: p.reference,
    notes: p.notes,
    status: p.status,
    voided: p.voidedAt ? { at: p.voidedAt.toISOString(), by: p.voidedBy?.name ?? "", reason: p.voidReason ?? "" } : null,
    supplier: p.supplier,
    items: p.allocations.map((a) =>
      a.purchase
        ? {
            kind: "purchase" as const,
            id: a.purchase.id,
            number: a.purchase.purchaseNumber,
            supplierRef: a.purchase.supplierInvoiceRef,
            date: fromDbDate(a.purchase.purchaseDate),
            total: a.purchase.totalAmount.toFixed(2),
            applied: a.amount.toFixed(2),
            outstanding: a.purchase.totalAmount.minus(a.purchase.paidAmount).minus(a.purchase.adjustedAmount).toFixed(2),
          }
        : {
            kind: "opening" as const,
            id: a.openingBalance!.id,
            number: a.openingBalance!.balanceNumber,
            supplierRef: null,
            date: fromDbDate(a.openingBalance!.balanceDate),
            total: a.openingBalance!.amount.toFixed(2),
            applied: a.amount.toFixed(2),
            outstanding: a.openingBalance!.status === "POSTED" ? a.openingBalance!.amount.minus(a.openingBalance!.paidAmount).toFixed(2) : "0.00",
          },
    ),
    business,
  };
}

// ============================================================= expenses ===

export type ExpenseListParams = { q: string; category: string; method: PaymentMethod | ""; status: RecordStatus | ""; from: string; to: string; page: number };

export function parseExpenseListParams(raw: RawSearchParams): ExpenseListParams {
  const status = first(raw, "status");
  return {
    q: searchParam(raw),
    category: idParam(raw, "category"),
    method: methodParam(raw),
    status: status === "POSTED" || status === "VOIDED" ? status : "",
    from: dayParam(raw, "from"),
    to: dayParam(raw, "to"),
    page: pageParam(raw),
  };
}

export async function listExpenses(params: ExpenseListParams, take: number | null = PAGE_SIZE) {
  await verifySession();
  const and: Prisma.ExpenseWhereInput[] = [];
  if (params.q) {
    and.push({
      OR: [
        { expenseNumber: { contains: params.q, mode: "insensitive" } },
        { description: { contains: params.q, mode: "insensitive" } },
        { payee: { contains: params.q, mode: "insensitive" } },
        { reference: { contains: params.q, mode: "insensitive" } },
      ],
    });
  }
  if (params.category) and.push({ categoryId: params.category });
  if (params.method) and.push({ method: params.method });
  if (params.status) and.push({ status: params.status });
  if (params.from) and.push({ expenseDate: { gte: toDbDate(params.from) } });
  if (params.to) and.push({ expenseDate: { lte: toDbDate(params.to) } });
  const where: Prisma.ExpenseWhereInput = { AND: and };
  const [total, sum, byCategory] = await Promise.all([
    prisma.expense.count({ where }),
    prisma.expense.aggregate({ where: { AND: [...and, { status: "POSTED" }] }, _sum: { amount: true } }),
    prisma.expense.groupBy({ by: ["categoryId"], where: { AND: [...and, { status: "POSTED" }] }, _sum: { amount: true }, _count: true }),
  ]);
  const pageCount = take ? Math.max(1, Math.ceil(total / take)) : 1;
  const page = Math.min(params.page, pageCount);
  const [rows, categories] = await Promise.all([
    prisma.expense.findMany({
      where,
      orderBy: [{ expenseDate: "desc" }, { createdAt: "desc" }],
      skip: take ? (page - 1) * take : 0,
    take: take ?? 2000,
      select: { id: true, expenseNumber: true, expenseDate: true, amount: true, method: true, payee: true, description: true, reference: true, status: true, category: { select: { id: true, name: true } } },
    }),
    prisma.expenseCategory.findMany({ select: { id: true, name: true } }),
  ]);
  const names = new Map(categories.map((c) => [c.id, c.name]));
  return {
    rows: rows.map((e) => ({
      id: e.id,
      number: e.expenseNumber,
      date: fromDbDate(e.expenseDate),
      amount: e.amount.toFixed(2),
      method: e.method,
      payee: e.payee,
      description: e.description,
      reference: e.reference,
      status: e.status,
      category: e.category,
    })),
    total,
    pageCount,
    page,
    sum: (sum._sum.amount ?? ZERO).toFixed(2),
    byCategory: byCategory
      .map((c) => ({ id: c.categoryId, name: names.get(c.categoryId) ?? "", count: c._count, amount: (c._sum.amount ?? ZERO).toFixed(2) }))
      .sort((a, b) => Number(b.amount) - Number(a.amount)),
  };
}

export async function getExpense(id: string) {
  await verifySession();
  if (!UUID_RE.test(id)) return null;
  const e = await prisma.expense.findUnique({
    where: { id },
    select: {
      id: true,
      expenseNumber: true,
      expenseDate: true,
      createdAt: true,
      amount: true,
      method: true,
      payee: true,
      description: true,
      reference: true,
      notes: true,
      status: true,
      voidedAt: true,
      voidReason: true,
      category: { select: { id: true, name: true } },
      createdBy: { select: { name: true } },
      voidedBy: { select: { name: true } },
    },
  });
  if (!e) return null;
  return {
    ...e,
    date: fromDbDate(e.expenseDate),
    createdAt: e.createdAt.toISOString(),
    amount: e.amount.toFixed(2),
    voided: e.voidedAt ? { at: e.voidedAt.toISOString(), by: e.voidedBy?.name ?? "", reason: e.voidReason ?? "" } : null,
  };
}

export async function listExpenseCategories() {
  await verifySession();
  const [categories, sums] = await Promise.all([
    prisma.expenseCategory.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true, isActive: true } }),
    prisma.expense.groupBy({ by: ["categoryId"], where: { status: "POSTED" }, _sum: { amount: true }, _count: true }),
  ]);
  const byId = new Map(sums.map((s) => [s.categoryId, s]));
  return categories.map((c) => ({ ...c, count: byId.get(c.id)?._count ?? 0, amount: (byId.get(c.id)?._sum.amount ?? ZERO).toFixed(2) }));
}

// ============================================================= cashbook ===

export type CashbookParams = { q: string; direction: "IN" | "OUT" | ""; type: CashbookEntryType | ""; method: PaymentMethod | ""; from: string; to: string; page: number };
const CASH_TYPES: CashbookEntryType[] = ["CUSTOMER_PAYMENT", "SUPPLIER_PAYMENT", "EXPENSE", "OPENING_BALANCE", "OWNER_CONTRIBUTION", "OWNER_DRAWING", "REVERSAL"];

export function parseCashbookParams(raw: RawSearchParams): CashbookParams {
  const direction = first(raw, "direction");
  const type = first(raw, "type") as CashbookEntryType;
  return {
    q: searchParam(raw),
    direction: direction === "IN" || direction === "OUT" ? direction : "",
    type: CASH_TYPES.includes(type) ? type : "",
    method: methodParam(raw),
    from: dayParam(raw, "from"),
    to: dayParam(raw, "to"),
    page: pageParam(raw),
  };
}

type CashRow = { id: string; balance: unknown; total_count: number };

export type CashPosition = {
  /** Cash and bank the business holds now: every cashbook entry, IN minus OUT (= the cashbook's closing balance). */
  available: string;
  /** Opening balances recorded (active). */
  opening: string;
  /** Money that came in (active entries, opening balances excluded): customer payments, owner contributions... */
  moneyIn: string;
  /** Money that went out (active entries): supplier payments, expenses, drawings. */
  moneyOut: string;
  /** Creation time (ISO) of the newest cashbook entry, null when there is none. */
  lastEntryAt: string | null;
  entries: number;
  /** When these figures were read (ISO). */
  asOf: string;
};

/**
 * The business's cash position, all time, from the cashbook (the one record of
 * real money). available = opening + moneyIn - moneyOut: a voided payment or
 * expense and its reversal are in neither in nor out (they cancel), and an
 * "Already paid" purchase (T122) never writes a cashbook entry, so it can't move it.
 */
export async function getCashPosition(): Promise<CashPosition> {
  await verifySession();
  const E = sqlTable("cashbook_entries");
  const active = Prisma.sql`e.entry_type <> 'REVERSAL' AND NOT EXISTS (SELECT 1 FROM ${E} r WHERE r.reversal_of_id = e.id)`;
  const [row] = await prisma.$queryRaw<{ available: unknown; opening: unknown; money_in: unknown; money_out: unknown; last_at: Date | null; entries: number }[]>`
    SELECT COALESCE(SUM(CASE WHEN e.direction = 'IN' THEN e.amount ELSE -e.amount END), 0) AS available,
           COALESCE(SUM(e.amount) FILTER (WHERE e.direction = 'IN' AND e.entry_type = 'OPENING_BALANCE' AND ${active}), 0) AS opening,
           COALESCE(SUM(e.amount) FILTER (WHERE e.direction = 'IN' AND e.entry_type <> 'OPENING_BALANCE' AND ${active}), 0) AS money_in,
           COALESCE(SUM(e.amount) FILTER (WHERE e.direction = 'OUT' AND ${active}), 0) AS money_out,
           MAX(e.created_at) AS last_at,
           COUNT(*)::int AS entries
    FROM ${E} e`;
  return {
    available: m2(row?.available),
    opening: m2(row?.opening),
    moneyIn: m2(row?.money_in),
    moneyOut: m2(row?.money_out),
    lastEntryAt: row?.last_at ? row.last_at.toISOString() : null,
    entries: row?.entries ?? 0,
    asOf: new Date().toISOString(),
  };
}

/**
 * The cashbook: every money-in and money-out entry with a running balance
 * over the whole ledger (oldest first), filtered for display. The balance
 * starts from zero, or from an opening-balance entry if one was recorded.
 */
export async function listCashbook(params: CashbookParams, take: number | null = PAGE_SIZE) {
  await verifySession();
  const E = sqlTable("cashbook_entries");
  const conds: Prisma.Sql[] = [Prisma.sql`TRUE`];
  if (params.direction) conds.push(Prisma.sql`direction::text = ${params.direction}`);
  if (params.type) conds.push(Prisma.sql`entry_type::text = ${params.type}`);
  if (params.method) conds.push(Prisma.sql`method::text = ${params.method}`);
  if (params.from) conds.push(Prisma.sql`entry_date >= ${params.from}::date`);
  if (params.to) conds.push(Prisma.sql`entry_date <= ${params.to}::date`);
  if (params.q) {
    const like = `%${params.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    conds.push(Prisma.sql`description ILIKE ${like}`);
  }
  const where = Prisma.join(conds, " AND ");
  const limit = take ? Prisma.sql`LIMIT ${take} OFFSET ${(params.page - 1) * take}` : Prisma.sql`LIMIT 2000`;
  const order = take ? Prisma.sql`entry_date DESC, created_at DESC, id DESC` : Prisma.sql`entry_date ASC, created_at ASC, id ASC`;
  const page = await prisma.$queryRaw<CashRow[]>`
    WITH ledger AS (
      SELECT id, entry_date, created_at, direction, entry_type, method, description,
             SUM(CASE WHEN direction = 'IN' THEN amount ELSE -amount END) OVER (ORDER BY entry_date, created_at, id) AS balance
      FROM ${E})
    SELECT id, balance, (count(*) OVER ())::int AS total_count FROM ledger WHERE ${where} ORDER BY ${order} ${limit}`;
  const ids = page.map((r) => r.id);
  const entries = await prisma.cashbookEntry.findMany({
    where: { id: { in: ids } },
    select: {
      id: true,
      entryDate: true,
      createdAt: true,
      direction: true,
      entryType: true,
      amount: true,
      method: true,
      description: true,
      customerPayment: { select: { id: true, receiptNumber: true, shop: { select: { id: true, name: true } } } },
      supplierPayment: { select: { id: true, paymentNumber: true, supplier: { select: { id: true, name: true } } } },
      expense: { select: { id: true, expenseNumber: true, category: { select: { name: true } } } },
      reversalOf: { select: { id: true, entryType: true } },
      reversedBy: { select: { id: true } },
    },
  });
  const byId = new Map(entries.map((e) => [e.id, e]));
  const balances = new Map(page.map((r) => [r.id, m2(r.balance)]));
  const rows = ids.map((id) => {
    const e = byId.get(id)!;
    const reference = e.customerPayment
      ? { label: e.customerPayment.receiptNumber, href: `/payments/received/${e.customerPayment.id}` }
      : e.supplierPayment
        ? { label: e.supplierPayment.paymentNumber, href: `/payments/supplier-payments/${e.supplierPayment.id}` }
        : e.expense
          ? { label: e.expense.expenseNumber, href: `/expenses/${e.expense.id}` }
          : null;
    const party = e.customerPayment
      ? { label: e.customerPayment.shop.name, href: `/payments/shops/${e.customerPayment.shop.id}` }
      : e.supplierPayment
        ? { label: e.supplierPayment.supplier.name, href: `/payments/suppliers/${e.supplierPayment.supplier.id}` }
        : e.expense
          ? { label: e.expense.category.name, href: null }
          : null;
    return {
      id: e.id,
      date: fromDbDate(e.entryDate),
      createdAt: e.createdAt.toISOString(),
      direction: e.direction,
      type: e.entryType,
      amount: e.amount.toFixed(2),
      method: e.method,
      description: e.description,
      reference,
      party,
      reversed: Boolean(e.reversedBy),
      manual: ["OPENING_BALANCE", "OWNER_CONTRIBUTION", "OWNER_DRAWING"].includes(e.entryType),
      balance: balances.get(e.id)!,
    };
  });
  // Money in / out count active entries only: a voided payment or expense and its reversal are listed
  // (marked) but are neither money in nor money out. Opening and closing balances use every entry (same net).
  const active = Prisma.sql`entry_type <> 'REVERSAL' AND NOT EXISTS (SELECT 1 FROM ${E} r WHERE r.reversal_of_id = e.id)`;
  const sums = await prisma.$queryRaw<{ money_in: unknown; money_out: unknown; opening: unknown; closing: unknown; has_opening: boolean }[]>`
    SELECT COALESCE(SUM(amount) FILTER (WHERE direction = 'IN' AND ${active} AND ${where}), 0) AS money_in,
           COALESCE(SUM(amount) FILTER (WHERE direction = 'OUT' AND ${active} AND ${where}), 0) AS money_out,
           COALESCE(SUM(CASE WHEN direction = 'IN' THEN amount ELSE -amount END) FILTER (WHERE ${params.from ? Prisma.sql`entry_date < ${params.from}::date` : Prisma.sql`FALSE`}), 0) AS opening,
           COALESCE(SUM(CASE WHEN direction = 'IN' THEN amount ELSE -amount END) FILTER (WHERE ${params.to ? Prisma.sql`entry_date <= ${params.to}::date` : Prisma.sql`TRUE`}), 0) AS closing,
           bool_or(entry_type = 'OPENING_BALANCE') AS has_opening
    FROM ${E} e`;
  const total = page[0]?.total_count ?? 0;
  return {
    rows,
    total,
    pageCount: take ? Math.max(1, Math.ceil(total / take)) : 1,
    moneyIn: m2(sums[0]?.money_in),
    moneyOut: m2(sums[0]?.money_out),
    opening: m2(sums[0]?.opening),
    closing: m2(sums[0]?.closing),
    hasOpening: Boolean(sums[0]?.has_opening),
  };
}

export type { PaymentStatus };
