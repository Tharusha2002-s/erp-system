import "server-only";

import { verifySession } from "@/lib/auth/dal";
import { getBusinessContext } from "@/lib/business-context";
import { type DeliveryFormPrefill, type DeliveryShopOption, listDeliveryBatches } from "@/lib/deliveries/queries";
import { shopBalances } from "@/lib/finance/queries";
import { Prisma } from "@/lib/generated/prisma/client";
import type { ShopOrderStatus } from "@/lib/generated/prisma/enums";
import { PAGE_SIZE, type RawSearchParams, first } from "@/lib/list-params";
import { prisma } from "@/lib/prisma";
import { calendarDateIn, fromDbDate } from "@/lib/time";
import { type OrderProgressLine, deliveredByProduct, orderProgress, suggestBatches } from "./rules";

/**
 * Shop order queries (T132). Every export verifies the session. An order is
 * never a sale: nothing here reads it into sales, receivables or cash.
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ZERO = new Prisma.Decimal(0);
const OPEN: ShopOrderStatus[] = ["PENDING", "PARTIALLY_DELIVERED"];

// ----------------------------------------------------------- order form ---

export type OrderProductOption = {
  id: string;
  nameEn: string;
  nameSi: string | null;
  sku: string | null;
  unit: string;
  allowsDecimal: boolean;
  /** In stock now (information only: an order never takes stock). */
  available: string;
  /** Suggested selling price: the product's last delivered price, else its newest batch's recommended price. */
  price: string | null;
};

/** Active products for an order (in stock or not: they are delivered later), by English or Sinhala name or code. */
export async function searchOrderProducts(q: string): Promise<OrderProductOption[]> {
  await verifySession();
  const query = String(q ?? "").normalize("NFC").trim().slice(0, 100);
  const products = await prisma.product.findMany({
    where: {
      isActive: true,
      ...(query
        ? { OR: [{ nameEn: { contains: query, mode: "insensitive" } }, { nameSi: { contains: query } }, { sku: { contains: query.toUpperCase() } }] }
        : {}),
    },
    orderBy: { nameEn: "asc" },
    take: 20,
    select: { id: true, nameEn: true, nameSi: true, sku: true, unit: { select: { symbol: true, allowsDecimal: true } } },
  });
  return orderProductOptions(products);
}

async function orderProductOptions(products: { id: string; nameEn: string; nameSi: string | null; sku: string | null; unit: { symbol: string; allowsDecimal: boolean } }[]): Promise<OrderProductOption[]> {
  const ids = products.map((p) => p.id);
  if (ids.length === 0) return [];
  const [stock, lastLines, batches] = await Promise.all([
    prisma.stockBatch.groupBy({ by: ["productId"], where: { productId: { in: ids }, status: "ACTIVE" }, _sum: { remainingQuantity: true } }),
    prisma.deliveryLine.findMany({
      where: { productId: { in: ids }, replacedAt: null, delivery: { status: "POSTED" } },
      orderBy: [{ delivery: { deliveryDate: "desc" } }, { delivery: { createdAt: "desc" } }, { lineNo: "desc" }],
      distinct: ["productId"],
      select: { productId: true, distributorUnitPrice: true },
    }),
    prisma.stockBatch.findMany({
      where: { productId: { in: ids }, status: { in: ["ACTIVE", "PENDING_RECEIPT"] }, recommendedUnitPrice: { gt: 0 } },
      orderBy: [{ createdAt: "desc" }],
      distinct: ["productId"],
      select: { productId: true, recommendedUnitPrice: true },
    }),
  ]);
  const available = new Map(stock.map((s) => [s.productId, (s._sum.remainingQuantity ?? ZERO).toString()]));
  const last = new Map(lastLines.map((l) => [l.productId, l.distributorUnitPrice.toFixed(2)]));
  const recommended = new Map(batches.map((b) => [b.productId, b.recommendedUnitPrice.toFixed(2)]));
  return products.map((p) => ({
    id: p.id,
    nameEn: p.nameEn,
    nameSi: p.nameSi,
    sku: p.sku,
    unit: p.unit.symbol,
    allowsDecimal: p.unit.allowsDecimal,
    available: available.get(p.id) ?? "0",
    price: last.get(p.id) ?? recommended.get(p.id) ?? null,
  }));
}

async function shopOption(shopId: string): Promise<DeliveryShopOption | null> {
  if (!UUID_RE.test(shopId)) return null;
  const shop = await prisma.shop.findUnique({ where: { id: shopId }, select: { id: true, name: true, ownerName: true, phone: true, address: true, city: true, isActive: true } });
  if (!shop?.isActive) return null;
  const balance = (await shopBalances([shop.id])).get(shop.id);
  return { id: shop.id, name: shop.name, ownerName: shop.ownerName, phone: shop.phone, address: shop.address, city: shop.city, outstanding: balance?.outstanding ?? "0.00", openInvoices: balance?.openItems ?? 0 };
}

/** /orders/new: today and an optional pre-selected shop (?shop=) with what it owes (shown, never printed). */
export async function getOrderFormContext(input: { shopId: string }) {
  await verifySession();
  const { timezone, currency } = await getBusinessContext();
  return { today: calendarDateIn(timezone), currency, shop: await shopOption(input.shopId) };
}

// ----------------------------------------------------------------- list ---

export type OrderListParams = { status: "open" | ShopOrderStatus | "all"; shop: string; q: string; page: number };

export function parseOrderListParams(raw: RawSearchParams): OrderListParams {
  const status = first(raw, "status");
  const valid = ["open", "all", "PENDING", "PARTIALLY_DELIVERED", "DELIVERED", "CANCELLED"];
  return {
    status: (valid.includes(status) ? status : "open") as OrderListParams["status"],
    shop: UUID_RE.test(first(raw, "shop")) ? first(raw, "shop") : "",
    q: first(raw, "q").normalize("NFC").trim().slice(0, 100),
    page: Math.max(1, Number.parseInt(first(raw, "page"), 10) || 1),
  };
}

export type OrderRow = { id: string; number: string; date: string; shopId: string; shop: string; status: ShopOrderStatus; expectedTotal: string; products: number; deliveries: number };

export async function listOrders(params: OrderListParams) {
  await verifySession();
  const where: Prisma.ShopOrderWhereInput = {
    ...(params.status === "open" ? { status: { in: OPEN } } : params.status === "all" ? {} : { status: params.status }),
    ...(params.shop ? { shopId: params.shop } : {}),
    ...(params.q ? { OR: [{ orderNumber: { contains: params.q, mode: "insensitive" } }, { shopNameSnapshot: { contains: params.q, mode: "insensitive" } }] } : {}),
  };
  const [rows, total, open] = await Promise.all([
    prisma.shopOrder.findMany({
      where,
      orderBy: [{ orderDate: "desc" }, { createdAt: "desc" }],
      skip: (params.page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      select: {
        id: true,
        orderNumber: true,
        orderDate: true,
        shopId: true,
        shopNameSnapshot: true,
        status: true,
        expectedTotal: true,
        _count: { select: { lines: true, deliveries: { where: { status: "POSTED" } } } },
      },
    }),
    prisma.shopOrder.count({ where }),
    pendingOrdersSummary(),
  ]);
  return {
    rows: rows.map(
      (o): OrderRow => ({
        id: o.id,
        number: o.orderNumber,
        date: fromDbDate(o.orderDate),
        shopId: o.shopId,
        shop: o.shopNameSnapshot,
        status: o.status,
        expectedTotal: o.expectedTotal.toFixed(2),
        products: o._count.lines,
        deliveries: o._count.deliveries,
      }),
    ),
    total,
    pageCount: Math.max(1, Math.ceil(total / PAGE_SIZE)),
    open,
  };
}

/** Orders waiting to be delivered (pending or partly delivered): never part of what shops owe. */
export async function pendingOrdersSummary(): Promise<{ count: number; value: string; shops: number }> {
  await verifySession();
  const [agg, shops] = await Promise.all([
    prisma.shopOrder.aggregate({ where: { status: { in: OPEN } }, _count: true, _sum: { expectedTotal: true } }),
    prisma.shopOrder.groupBy({ by: ["shopId"], where: { status: { in: OPEN } } }),
  ]);
  return { count: agg._count, value: (agg._sum.expectedTotal ?? ZERO).toFixed(2), shops: shops.length };
}

/** A shop's orders still to deliver, newest first (shop page, delivery form). */
export async function listShopOpenOrders(shopId: string) {
  await verifySession();
  if (!UUID_RE.test(shopId)) return [];
  const orders = await prisma.shopOrder.findMany({
    where: { shopId, status: { in: OPEN } },
    orderBy: [{ orderDate: "desc" }, { createdAt: "desc" }],
    select: { id: true, orderNumber: true, orderDate: true, status: true, expectedTotal: true, lines: { orderBy: { lineNo: "asc" }, select: { invoiceDisplayNameSnapshot: true, quantity: true, product: { select: { unit: { select: { symbol: true } } } } } } },
  });
  return orders.map((o) => ({
    id: o.id,
    number: o.orderNumber,
    date: fromDbDate(o.orderDate),
    status: o.status,
    expectedTotal: o.expectedTotal.toFixed(2),
    items: o.lines.map((l) => ({ name: l.invoiceDisplayNameSnapshot, quantity: l.quantity.toString(), unit: l.product.unit.symbol })),
  }));
}

// --------------------------------------------------------------- detail ---

/** Delivered quantities per product over an order's valid deliveries (their current lines). */
async function deliveredFor(orderId: string): Promise<Map<string, string>> {
  const lines = await prisma.deliveryLine.findMany({
    where: { replacedAt: null, delivery: { orderId, status: "POSTED" } },
    select: { productId: true, quantity: true },
  });
  return deliveredByProduct(lines.map((l) => ({ productId: l.productId, quantity: l.quantity.toString() })));
}

export type OrderDetail = NonNullable<Awaited<ReturnType<typeof getOrder>>>;

/** One order with its lines (ordered / delivered / still to deliver), its deliveries and the shop's balance (internal). */
export async function getOrder(id: string) {
  await verifySession();
  if (!UUID_RE.test(id)) return null;
  const order = await prisma.shopOrder.findUnique({
    where: { id },
    select: {
      id: true,
      orderNumber: true,
      orderDate: true,
      status: true,
      shopId: true,
      shopNameSnapshot: true,
      shopOwnerNameSnapshot: true,
      shopPhoneSnapshot: true,
      shopAddressSnapshot: true,
      expectedTotal: true,
      notes: true,
      createdAt: true,
      closedAt: true,
      closeReason: true,
      createdBy: { select: { name: true } },
      closedBy: { select: { name: true } },
      shop: { select: { isActive: true } },
      lines: {
        orderBy: { lineNo: "asc" },
        select: { productId: true, invoiceDisplayNameSnapshot: true, productNameEnSnapshot: true, quantity: true, unitPrice: true, lineTotal: true, product: { select: { sku: true, unit: { select: { symbol: true } } } } },
      },
      deliveries: {
        orderBy: [{ deliveryDate: "asc" }, { createdAt: "asc" }],
        select: { id: true, invoiceNumber: true, deliveryDate: true, totalAmount: true, status: true, paymentStatus: true, lines: { where: { replacedAt: null }, select: { productId: true, quantity: true } } },
      },
    },
  });
  if (!order) return null;
  const [delivered, balance, { currency, timezone }] = await Promise.all([deliveredFor(order.id), shopBalances([order.shopId]), getBusinessContext()]);
  const progress = orderProgress(
    order.lines.map((l) => ({ productId: l.productId, quantity: l.quantity.toString() })),
    delivered,
  );
  const byProduct = new Map(progress.lines.map((p) => [p.productId, p]));
  const ordered = new Set(order.lines.map((l) => l.productId));
  return {
    id: order.id,
    number: order.orderNumber,
    date: fromDbDate(order.orderDate),
    createdAt: order.createdAt.toISOString(),
    createdBy: order.createdBy.name,
    status: order.status,
    shop: { id: order.shopId, name: order.shopNameSnapshot, owner: order.shopOwnerNameSnapshot, phone: order.shopPhoneSnapshot, address: order.shopAddressSnapshot, isActive: order.shop.isActive },
    /** What the shop owes now (internal reference only; never printed on the order). */
    shopOutstanding: balance.get(order.shopId)?.outstanding ?? "0.00",
    expectedTotal: order.expectedTotal.toFixed(2),
    notes: order.notes,
    closed: order.closedAt ? { at: order.closedAt.toISOString(), by: order.closedBy?.name ?? "", reason: order.closeReason } : null,
    lines: order.lines.map((l) => ({
      name: l.invoiceDisplayNameSnapshot,
      nameEn: l.productNameEnSnapshot,
      sku: l.product.sku,
      unit: l.product.unit.symbol,
      unitPrice: l.unitPrice.toFixed(2),
      lineTotal: l.lineTotal.toFixed(2),
      ...(byProduct.get(l.productId) as OrderProgressLine),
    })),
    complete: progress.complete,
    deliveries: order.deliveries.map((d) => ({
      id: d.id,
      number: d.invoiceNumber,
      date: fromDbDate(d.deliveryDate),
      total: d.totalAmount.toFixed(2),
      status: d.status,
      paymentStatus: d.paymentStatus,
      /** Products delivered that were not on the order. */
      extras: d.lines.filter((l) => !ordered.has(l.productId)).length,
    })),
    currency,
    timezone,
  };
}

// --------------------------------------------- order confirmation (print) ---

/**
 * The shop-facing order confirmation (printed): business, shop, order number
 * and date, products with ordered quantity, unit selling price and subtotal,
 * and the expected total. Deliberately NOT selected: the shop's balance, any
 * payment, buying prices, costs or profit, the owner's notes.
 */
export async function getOrderConfirmation(id: string) {
  await verifySession();
  if (!UUID_RE.test(id)) return null;
  const [order, settings, { currency, timezone }] = await Promise.all([
    prisma.shopOrder.findUnique({
      where: { id },
      select: {
        orderNumber: true,
        orderDate: true,
        createdAt: true,
        status: true,
        shopNameSnapshot: true,
        shopOwnerNameSnapshot: true,
        shopPhoneSnapshot: true,
        shopAddressSnapshot: true,
        expectedTotal: true,
        lines: {
          orderBy: { lineNo: "asc" },
          select: { invoiceDisplayNameSnapshot: true, productNameEnSnapshot: true, unitNameSnapshot: true, quantity: true, unitPrice: true, lineTotal: true, product: { select: { unit: { select: { symbol: true } } } } },
        },
      },
    }),
    prisma.businessSettings.findUnique({
      where: { id: 1 },
      select: { businessName: true, addressLine: true, phone: true, email: true, registrationNo: true, logoUrl: true, signatoryName: true, signatoryTitle: true, receiptPaperMm: true },
    }),
    getBusinessContext(),
  ]);
  if (!order) return null;
  return {
    number: order.orderNumber,
    date: fromDbDate(order.orderDate),
    issuedAt: order.createdAt.toISOString(),
    timezone,
    cancelled: order.status === "CANCELLED",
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
    shop: { name: order.shopNameSnapshot, ownerName: order.shopOwnerNameSnapshot, phone: order.shopPhoneSnapshot, address: order.shopAddressSnapshot },
    lines: order.lines.map((l) => ({
      displayName: l.invoiceDisplayNameSnapshot,
      nameEn: l.productNameEnSnapshot,
      unit: l.unitNameSnapshot,
      unitSymbol: l.product.unit.symbol,
      quantity: l.quantity.toString(),
      unitPrice: l.unitPrice.toFixed(2),
      lineTotal: l.lineTotal.toFixed(2),
    })),
    total: order.expectedTotal.toFixed(2),
    currency,
  };
}

export type OrderConfirmation = NonNullable<Awaited<ReturnType<typeof getOrderConfirmation>>>;

// ------------------------------------------------- deliver an order (form) ---

export type OrderForDelivery = {
  id: string;
  number: string;
  date: string;
  status: ShopOrderStatus;
  lines: { productId: string; name: string; unit: string; ordered: string; delivered: string; remaining: string; unitPrice: string }[];
  /** Products still to deliver that have no stock at all now (they can't be delivered today). */
  outOfStock: { name: string; remaining: string; unit: string }[];
  /** Products whose stock is less than what is still to deliver: the suggestion takes what there is. */
  short: { name: string; short: string; unit: string }[];
};

/**
 * /deliveries/new?order=: the order's shop, and for what is still to deliver
 * each product on its oldest batches with stock (a suggestion: the owner sees
 * and can change every batch, quantity and price before confirming), at the
 * order's selling price and the batch's retail price. Null when the order
 * can't be delivered (unknown, cancelled or already delivered).
 */
export async function getOrderDeliveryPrefill(orderId: string): Promise<{ order: OrderForDelivery; prefill: DeliveryFormPrefill } | null> {
  await verifySession();
  const order = await getOrder(orderId);
  if (!order || !(OPEN as string[]).includes(order.status) || !order.shop.isActive) return null;
  const shop = await shopOption(order.shop.id);
  if (!shop) return null;
  const prefill: DeliveryFormPrefill = { shop, products: [], invoiceNote: "", fromNumber: null };
  const outOfStock: OrderForDelivery["outOfStock"] = [];
  const short: OrderForDelivery["short"] = [];
  const options = await prisma.product.findMany({
    where: { id: { in: order.lines.map((l) => l.productId) } },
    select: { id: true, nameEn: true, nameSi: true, sku: true, imageUrl: true, isActive: true, unit: { select: { symbol: true, allowsDecimal: true } } },
  });
  for (const line of order.lines) {
    if ((Number(line.remaining) || 0) <= 0) continue;
    const product = options.find((p) => p.id === line.productId);
    const batches = product?.isActive ? await listDeliveryBatches(line.productId) : [];
    if (!product || batches.length === 0) {
      outOfStock.push({ name: line.name, remaining: line.remaining, unit: line.unit });
      continue;
    }
    const suggestion = suggestBatches(batches, line.remaining);
    if ((Number(suggestion.short) || 0) > 0) short.push({ name: line.name, short: suggestion.short, unit: line.unit });
    const available = batches.reduce((sum, b) => sum.plus(b.available), ZERO).toString();
    prefill.products.push({
      product: { id: product.id, nameEn: product.nameEn, nameSi: product.nameSi, sku: product.sku, unit: product.unit.symbol, allowsDecimal: product.unit.allowsDecimal, imageUrl: product.imageUrl, available, batches: batches.length },
      batches,
      allocations: suggestion.allocations.map((a) => {
        const batch = batches.find((b) => b.id === a.batchId)!;
        return { batchId: a.batchId, quantity: a.quantity, distributorPrice: line.unitPrice, retailPrice: batch.defaults.retail?.price ?? "", saveAsBatchPrices: false };
      }),
    });
  }
  return {
    order: {
      id: order.id,
      number: order.number,
      date: order.date,
      status: order.status,
      lines: order.lines.map((l) => ({ productId: l.productId, name: l.name, unit: l.unit, ordered: l.ordered, delivered: l.delivered, remaining: l.remaining, unitPrice: l.unitPrice })),
      outOfStock,
      short,
    },
    prefill,
  };
}
