import "server-only";

import { verifySession } from "@/lib/auth/dal";
import { getBusinessContext } from "@/lib/business-context";
import { Prisma } from "@/lib/generated/prisma/client";
import type { PaymentStatus } from "@/lib/generated/prisma/enums";
import { PAGE_SIZE, type RawSearchParams, first } from "@/lib/list-params";
import { prisma } from "@/lib/prisma";
import { fromDbDate, isCalendarDay, toDbDate } from "@/lib/time";
import { type OrderState, orderStateOf } from "./rules";

/**
 * Orders (T134): sales collected from shops, delivered later. An order is a
 * delivery invoice with an order number; these queries read them as orders.
 * Every export verifies the session.
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ZERO = new Prisma.Decimal(0);
const PAYMENT_STATUSES: PaymentStatus[] = ["UNPAID", "PARTIALLY_PAID", "PAID"];

/** Posted orders waiting for delivery. */
const PENDING: Prisma.DeliveryWhereInput = { orderNumber: { not: null }, status: "POSTED", fulfilmentStatus: "PENDING_DELIVERY" };

// ----------------------------------------------------------------- list ---

export const ORDER_LIST_STATES = ["pending", "delivered", "cancelled", "all"] as const;
export type OrderListState = (typeof ORDER_LIST_STATES)[number];

export type OrderListParams = {
  q: string;
  state: OrderListState;
  payment: PaymentStatus | "";
  from: string;
  to: string;
  sort: "newest" | "oldest";
  page: number;
};

export function parseOrderListParams(raw: RawSearchParams): OrderListParams {
  const state = first(raw, "status") as OrderListState;
  const payment = first(raw, "payment") as PaymentStatus;
  const day = (key: string) => (isCalendarDay(first(raw, key)) ? first(raw, key) : "");
  return {
    q: first(raw, "q").normalize("NFC").trim().slice(0, 100),
    state: ORDER_LIST_STATES.includes(state) ? state : "pending",
    payment: PAYMENT_STATUSES.includes(payment) ? payment : "",
    from: day("from"),
    to: day("to"),
    sort: first(raw, "sort") === "oldest" ? "oldest" : "newest",
    page: Math.min(Math.max(Number.parseInt(first(raw, "page"), 10) || 1, 1), 10_000),
  };
}

export type OrderRow = {
  id: string;
  orderNumber: string;
  invoiceNumber: string;
  date: string;
  deliveredOn: string | null;
  shop: { id: string; name: string };
  products: number;
  quantity: string;
  total: string;
  /** Owner only: estimated while the order waits for delivery, actual once delivered. */
  profit: string;
  state: OrderState;
  paymentStatus: PaymentStatus;
  outstanding: string;
};

function orderWhere(params: OrderListParams): Prisma.DeliveryWhereInput {
  const and: Prisma.DeliveryWhereInput[] = [{ orderNumber: { not: null } }];
  if (params.state === "pending") and.push({ status: "POSTED", fulfilmentStatus: "PENDING_DELIVERY" });
  if (params.state === "delivered") and.push({ status: "POSTED", fulfilmentStatus: "DELIVERED" });
  if (params.state === "cancelled") and.push({ status: "VOIDED" });
  if (params.payment) and.push({ paymentStatus: params.payment, status: "POSTED" });
  if (params.from) and.push({ orderDate: { gte: toDbDate(params.from) } });
  if (params.to) and.push({ orderDate: { lte: toDbDate(params.to) } });
  if (params.q) {
    and.push({
      OR: [
        { orderNumber: { contains: params.q, mode: "insensitive" } },
        { invoiceNumber: { contains: params.q, mode: "insensitive" } },
        { shopNameSnapshot: { contains: params.q, mode: "insensitive" } },
        { shop: { name: { contains: params.q, mode: "insensitive" } } },
      ],
    });
  }
  return { AND: and };
}

export async function listOrders(params: OrderListParams) {
  await verifySession();
  const where = orderWhere(params);
  const total = await prisma.delivery.count({ where });
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(params.page, pageCount);
  const direction = params.sort === "oldest" ? "asc" : "desc";
  const orders = await prisma.delivery.findMany({
    where,
    orderBy: [{ orderDate: direction }, { createdAt: direction }],
    skip: (page - 1) * PAGE_SIZE,
    take: PAGE_SIZE,
    select: {
      id: true,
      orderNumber: true,
      invoiceNumber: true,
      orderDate: true,
      deliveryDate: true,
      deliveredOn: true,
      shopId: true,
      shopNameSnapshot: true,
      totalAmount: true,
      cogsAmount: true,
      paidAmount: true,
      adjustedAmount: true,
      paymentStatus: true,
      status: true,
      fulfilmentStatus: true,
      lines: { where: { replacedAt: null }, select: { productId: true, quantity: true } },
    },
  });
  const rows = orders.map((o): OrderRow => {
    const state = orderStateOf(o.status, o.fulfilmentStatus);
    return {
      id: o.id,
      orderNumber: o.orderNumber ?? "",
      invoiceNumber: o.invoiceNumber,
      date: fromDbDate(o.orderDate ?? o.deliveryDate),
      deliveredOn: o.deliveredOn ? fromDbDate(o.deliveredOn) : null,
      shop: { id: o.shopId, name: o.shopNameSnapshot },
      products: new Set(o.lines.map((l) => l.productId)).size,
      quantity: o.lines.reduce((sum, l) => sum.plus(l.quantity), ZERO).toString(),
      total: o.totalAmount.toFixed(2),
      profit: o.totalAmount.minus(o.cogsAmount).toFixed(2),
      state,
      paymentStatus: o.paymentStatus,
      outstanding: state === "DELIVERED" ? o.totalAmount.minus(o.paidAmount).minus(o.adjustedAmount).toFixed(2) : "0.00",
    };
  });
  return { rows, total, pageCount, page };
}

/** Orders waiting for delivery (T135): not sales yet; their value and estimated profit, shown apart from sales. */
export async function pendingOrdersSummary(): Promise<{ count: number; value: string; profit: string; shops: number }> {
  await verifySession();
  const [agg, shops] = await Promise.all([
    prisma.delivery.aggregate({ where: PENDING, _count: true, _sum: { totalAmount: true, cogsAmount: true } }),
    prisma.delivery.groupBy({ by: ["shopId"], where: PENDING }),
  ]);
  const value = agg._sum.totalAmount ?? ZERO;
  return { count: agg._count, value: value.toFixed(2), profit: value.minus(agg._sum.cogsAmount ?? ZERO).toFixed(2), shops: shops.length };
}

/** A shop's orders waiting for delivery, oldest first (shop page, collect form). */
export async function listShopPendingOrders(shopId: string) {
  await verifySession();
  if (!UUID_RE.test(shopId)) return [];
  const orders = await prisma.delivery.findMany({
    where: { ...PENDING, shopId },
    orderBy: [{ orderDate: "asc" }, { createdAt: "asc" }],
    select: { id: true, orderNumber: true, deliveryDate: true, orderDate: true, totalAmount: true, lines: { where: { replacedAt: null }, select: { productId: true } } },
  });
  return orders.map((o) => ({
    id: o.id,
    number: o.orderNumber ?? "",
    date: fromDbDate(o.orderDate ?? o.deliveryDate),
    total: o.totalAmount.toFixed(2),
    products: new Set(o.lines.map((l) => l.productId)).size,
  }));
}

// --------------------------------------------- order confirmation (print) ---

export type OrderConfirmationLine = {
  id: string;
  displayName: string;
  nameEn: string;
  sku: string | null;
  batch: string;
  unit: string;
  unitSymbol: string;
  quantity: string;
  price: string;
  retailPrice: string;
  lineTotal: string;
  shopMargin: string;
};

/**
 * The shop-facing ORDER CONFIRMATION – PENDING DELIVERY (printed): business,
 * shop, order number and date, and per batch the product, code, batch number,
 * quantity, selling price, shop retail price and line total, with the totals
 * and the shop's estimated margin. Deliberately NOT selected: the shop's
 * balance, any payment, buying prices, costs or profit, internal notes.
 */
export async function getOrderConfirmation(id: string) {
  await verifySession();
  if (!UUID_RE.test(id)) return null;
  const [order, settings, { currency, timezone }] = await Promise.all([
    prisma.delivery.findUnique({
      where: { id },
      select: {
        id: true,
        orderNumber: true,
        invoiceNumber: true,
        deliveryDate: true,
        orderDate: true,
        createdAt: true,
        status: true,
        fulfilmentStatus: true,
        shopNameSnapshot: true,
        shopOwnerNameSnapshot: true,
        shopPhoneSnapshot: true,
        shopAddressSnapshot: true,
        totalAmount: true,
        shopPotentialProfit: true,
        invoiceNote: true,
        lines: {
          where: { replacedAt: null },
          orderBy: { lineNo: "asc" },
          select: {
            id: true,
            productId: true,
            invoiceDisplayNameSnapshot: true,
            productNameEnSnapshot: true,
            skuSnapshot: true,
            unitNameSnapshot: true,
            quantity: true,
            distributorUnitPrice: true,
            shopRetailUnitPrice: true,
            lineTotal: true,
            shopPotentialProfit: true,
            batch: { select: { batchNumber: true } },
            product: { select: { unit: { select: { symbol: true } } } },
          },
        },
      },
    }),
    prisma.businessSettings.findUnique({
      where: { id: 1 },
      select: { businessName: true, addressLine: true, phone: true, email: true, registrationNo: true, logoUrl: true, signatoryName: true, signatoryTitle: true, receiptPaperMm: true, showShopProfitOnInvoice: true },
    }),
    getBusinessContext(),
  ]);
  if (!order?.orderNumber) return null;
  return {
    id: order.id,
    number: order.orderNumber,
    invoiceNumber: order.invoiceNumber,
    date: fromDbDate(order.orderDate ?? order.deliveryDate),
    issuedAt: order.createdAt.toISOString(),
    timezone,
    state: orderStateOf(order.status, order.fulfilmentStatus),
    business: {
      name: settings?.businessName ?? "Retail Distribution",
      address: settings?.addressLine ?? null,
      phone: settings?.phone ?? null,
      email: settings?.email ?? null,
      registrationNo: settings?.registrationNo ?? null,
      logoUrl: settings?.logoUrl ?? null,
      signatoryName: settings?.signatoryName ?? null,
      signatoryTitle: settings?.signatoryTitle ?? null,
      receiptPaperMm: (settings?.receiptPaperMm === 58 ? 58 : 80) as 58 | 80,
    },
    showShopMargin: settings?.showShopProfitOnInvoice ?? true,
    shop: { name: order.shopNameSnapshot, ownerName: order.shopOwnerNameSnapshot, phone: order.shopPhoneSnapshot, address: order.shopAddressSnapshot },
    lines: order.lines.map(
      (l): OrderConfirmationLine => ({
        id: l.id,
        displayName: l.invoiceDisplayNameSnapshot,
        nameEn: l.productNameEnSnapshot,
        sku: l.skuSnapshot,
        batch: l.batch.batchNumber,
        unit: l.unitNameSnapshot,
        unitSymbol: l.product.unit.symbol,
        quantity: l.quantity.toString(),
        price: l.distributorUnitPrice.toFixed(2),
        retailPrice: l.shopRetailUnitPrice.toFixed(2),
        lineTotal: l.lineTotal.toFixed(2),
        shopMargin: l.shopPotentialProfit.toFixed(2),
      }),
    ),
    products: new Set(order.lines.map((l) => l.productId)).size,
    quantity: order.lines.reduce((sum, l) => sum.plus(l.quantity), ZERO).toString(),
    total: order.totalAmount.toFixed(2),
    shopMargin: order.shopPotentialProfit.toFixed(2),
    note: order.invoiceNote,
    currency,
  };
}

export type OrderConfirmation = NonNullable<Awaited<ReturnType<typeof getOrderConfirmation>>>;

/**
 * OWNER ONLY: the buying side of an order's current lines (batch buying price,
 * batch cost, gross profit and its percentage), keyed by line id, for the
 * internal print. Never passed to the shop's copy.
 */
export async function getOrderCosting(id: string) {
  await verifySession();
  if (!UUID_RE.test(id)) return null;
  const order = await prisma.delivery.findUnique({
    where: { id },
    select: {
      orderNumber: true,
      totalAmount: true,
      cogsAmount: true,
      lines: { where: { replacedAt: null }, select: { id: true, unitCostSnapshot: true, lineTotal: true, lineCost: true } },
    },
  });
  if (!order?.orderNumber) return null;
  const pct = (profit: Prisma.Decimal, total: Prisma.Decimal) => (total.isZero() ? null : profit.div(total).times(100).toFixed(2));
  const profit = order.totalAmount.minus(order.cogsAmount);
  return {
    lines: new Map(
      order.lines.map((l) => {
        const p = l.lineTotal.minus(l.lineCost);
        return [l.id, { unitCost: l.unitCostSnapshot.toString(), cost: l.lineCost.toFixed(2), profit: p.toFixed(2), percent: pct(p, l.lineTotal) }];
      }),
    ),
    cost: order.cogsAmount.toFixed(2),
    profit: profit.toFixed(2),
    percent: pct(profit, order.totalAmount),
  };
}

export type OrderCosting = NonNullable<Awaited<ReturnType<typeof getOrderCosting>>>;
