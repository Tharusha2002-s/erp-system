import "server-only";

import { verifySession } from "@/lib/auth/dal";
import { getBusinessContext } from "@/lib/business-context";
import { Prisma } from "@/lib/generated/prisma/client";
import type { FulfilmentStatus, PaymentMethod, PaymentStatus, RecordStatus, StockMovementType } from "@/lib/generated/prisma/enums";
import { openShopItems, shopBalances } from "@/lib/finance/queries";
import { balanceBefore } from "@/lib/finance/rules";
import { type OrderState, deliveryPaymentSummary, orderStateOf } from "@/lib/orders/rules";
import { type SelectableBatch, listSelectableBatches } from "@/lib/inventory/queries";
import { reservedByBatch } from "@/lib/inventory/reservations";
import { PAGE_SIZE, type RawSearchParams, first } from "@/lib/list-params";
import { prisma } from "@/lib/prisma";
import { calendarDateIn, fromDbDate, toDbDate, isCalendarDay } from "@/lib/time";
import { parseSignedFixed } from "@/lib/fixed-decimal";
import { type CustomerLine, availableForEdit, deliveryVoidBlock, heldByBatch, priceDefaults } from "./rules";

/**
 * Delivery / invoice queries. Every export verifies the session.
 *
 * PRIVACY (SRS 5.3, FR-INV-04): getCustomerInvoice() is the ONLY query behind
 * the shop-facing invoice. It selects shop-facing columns explicitly and never
 * reads buying prices, cost, profit, batches, suppliers or internal notes, so
 * they can't leak into the printed page, its PDF or its page data.
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ZERO = new Prisma.Decimal(0);
const PAYMENT_STATUSES: PaymentStatus[] = ["UNPAID", "PARTIALLY_PAID", "PAID"];

const idParam = (raw: RawSearchParams, key: string) => (UUID_RE.test(first(raw, key)) ? first(raw, key) : "");
const dayParam = (raw: RawSearchParams, key: string) => (isCalendarDay(first(raw, key)) ? first(raw, key) : "");

// =================================================================== list ===

export type DeliveryListParams = {
  q: string;
  shop: string;
  product: string;
  /** T134: delivered (the delivery history) or orders still waiting for delivery. */
  stage: "delivered" | "pending" | "";
  status: RecordStatus | "";
  payment: PaymentStatus | "";
  from: string;
  to: string;
  page: number;
};

export function parseDeliveryListParams(raw: RawSearchParams): DeliveryListParams {
  const status = first(raw, "status") as RecordStatus;
  const payment = first(raw, "payment") as PaymentStatus;
  return {
    q: first(raw, "q").normalize("NFC").trim().slice(0, 100),
    shop: idParam(raw, "shop"),
    product: idParam(raw, "product"),
    stage: first(raw, "stage") === "delivered" || first(raw, "stage") === "pending" ? (first(raw, "stage") as "delivered" | "pending") : "",
    status: status === "POSTED" || status === "VOIDED" ? status : "",
    payment: PAYMENT_STATUSES.includes(payment) ? payment : "",
    from: dayParam(raw, "from"),
    to: dayParam(raw, "to"),
    page: Math.min(Math.max(Number.parseInt(first(raw, "page"), 10) || 1, 1), 10_000),
  };
}

export type DeliveryRow = {
  id: string;
  number: string;
  orderNumber: string | null;
  fulfilment: FulfilmentStatus;
  deliveredOn: string | null;
  shop: { id: string; name: string };
  date: string;
  createdAt: string;
  products: number;
  quantity: string;
  total: string;
  paid: string;
  outstanding: string;
  paymentStatus: PaymentStatus;
  status: RecordStatus;
};

function deliveryWhere(params: DeliveryListParams): Prisma.DeliveryWhereInput {
  const and: Prisma.DeliveryWhereInput[] = [];
  if (params.q) {
    and.push({
      OR: [
        { invoiceNumber: { contains: params.q, mode: "insensitive" } },
        { orderNumber: { contains: params.q, mode: "insensitive" } },
        { shopNameSnapshot: { contains: params.q, mode: "insensitive" } },
        { shop: { name: { contains: params.q, mode: "insensitive" } } },
      ],
    });
  }
  if (params.shop) and.push({ shopId: params.shop });
  if (params.product) and.push({ lines: { some: { productId: params.product, replacedAt: null } } });
  if (params.status) and.push({ status: params.status });
  if (params.stage === "delivered") and.push({ fulfilmentStatus: "DELIVERED" });
  if (params.stage === "pending") and.push({ fulfilmentStatus: "PENDING_DELIVERY" });
  if (params.payment) and.push({ paymentStatus: params.payment, status: "POSTED" });
  if (params.from) and.push({ deliveryDate: { gte: toDbDate(params.from) } });
  if (params.to) and.push({ deliveryDate: { lte: toDbDate(params.to) } });
  return { AND: and };
}

export async function listDeliveries(params: DeliveryListParams) {
  await verifySession();
  const where = deliveryWhere(params);
  const total = await prisma.delivery.count({ where });
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(params.page, pageCount);
  const deliveries = await prisma.delivery.findMany({
    where,
    orderBy: [{ deliveryDate: "desc" }, { createdAt: "desc" }],
    skip: (page - 1) * PAGE_SIZE,
    take: PAGE_SIZE,
    select: {
      id: true,
      invoiceNumber: true,
      orderNumber: true,
      fulfilmentStatus: true,
      deliveredOn: true,
      shopId: true,
      shopNameSnapshot: true,
      deliveryDate: true,
      createdAt: true,
      totalAmount: true,
      paidAmount: true,
      adjustedAmount: true,
      paymentStatus: true,
      status: true,
    },
  });
  const lines = await prisma.deliveryLine.findMany({
    where: { deliveryId: { in: deliveries.map((d) => d.id) }, replacedAt: null },
    select: { deliveryId: true, productId: true, quantity: true },
  });
  const perDelivery = new Map<string, { products: Set<string>; quantity: Prisma.Decimal }>();
  for (const line of lines) {
    const entry = perDelivery.get(line.deliveryId) ?? { products: new Set<string>(), quantity: ZERO };
    entry.products.add(line.productId);
    entry.quantity = entry.quantity.plus(line.quantity);
    perDelivery.set(line.deliveryId, entry);
  }
  const rows: DeliveryRow[] = deliveries.map((d) => {
    const agg = perDelivery.get(d.id);
    return {
      id: d.id,
      number: d.invoiceNumber,
      orderNumber: d.orderNumber,
      fulfilment: d.fulfilmentStatus,
      deliveredOn: d.deliveredOn ? fromDbDate(d.deliveredOn) : null,
      shop: { id: d.shopId, name: d.shopNameSnapshot },
      date: fromDbDate(d.deliveryDate),
      createdAt: d.createdAt.toISOString(),
      products: agg?.products.size ?? 0,
      quantity: (agg?.quantity ?? ZERO).toString(),
      total: d.totalAmount.toFixed(2),
      paid: d.paidAmount.toFixed(2),
      // An order waiting for delivery is not owed yet (T134).
      outstanding: d.status === "VOIDED" || d.fulfilmentStatus === "PENDING_DELIVERY" ? "0.00" : d.totalAmount.minus(d.paidAmount).minus(d.adjustedAmount).toFixed(2),
      paymentStatus: d.paymentStatus,
      status: d.status,
    };
  });
  return { rows, total, pageCount, page };
}

/** Names for active filter chips (shop / product). */
export async function getDeliveryFilterNames(params: { shop: string; product: string }) {
  await verifySession();
  const [shop, product] = await Promise.all([
    params.shop ? prisma.shop.findUnique({ where: { id: params.shop }, select: { name: true } }) : null,
    params.product ? prisma.product.findUnique({ where: { id: params.product }, select: { nameEn: true } }) : null,
  ]);
  return { shop: shop?.name ?? null, product: product?.nameEn ?? null };
}

export async function listShopFilterOptions() {
  await verifySession();
  return prisma.shop.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true, isActive: true }, take: 500 });
}

/** Tiles on the delivery page (owner only): this month in the business time zone. */
export async function getDeliverySummary() {
  await verifySession();
  const { timezone } = await getBusinessContext();
  const today = calendarDateIn(timezone);
  const monthStart = `${today.slice(0, 7)}-01`;
  const [month, open, voided] = await Promise.all([
    // Sales are delivered orders only (T135), on their delivery date.
    prisma.delivery.aggregate({
      where: { status: "POSTED", fulfilmentStatus: "DELIVERED", deliveryDate: { gte: toDbDate(monthStart), lte: toDbDate(today) } },
      _count: true,
      _sum: { totalAmount: true, cogsAmount: true },
    }),
    prisma.delivery.aggregate({
      where: { status: "POSTED", fulfilmentStatus: "DELIVERED", paymentStatus: { not: "PAID" } },
      _count: true,
      _sum: { totalAmount: true, paidAmount: true, adjustedAmount: true },
    }),
    prisma.delivery.count({ where: { status: "VOIDED", deliveryDate: { gte: toDbDate(monthStart), lte: toDbDate(today) } } }),
  ]);
  const sales = month._sum.totalAmount ?? ZERO;
  const cogs = month._sum.cogsAmount ?? ZERO;
  const outstanding = (open._sum.totalAmount ?? ZERO).minus(open._sum.paidAmount ?? ZERO).minus(open._sum.adjustedAmount ?? ZERO);
  return {
    monthStart,
    today,
    invoices: month._count,
    sales: sales.toFixed(2),
    cogs: cogs.toFixed(2),
    profit: sales.minus(cogs).toFixed(2),
    openInvoices: open._count,
    outstanding: outstanding.toFixed(2),
    voided,
  };
}

// ============================================================ shop / form ===

export type DeliveryShopOption = {
  id: string;
  name: string;
  ownerName: string | null;
  phone: string | null;
  address: string | null;
  city: string | null;
  outstanding: string;
  openInvoices: number;
};

/** Outstanding per shop from records (invoices, payments and balance adjustments). */
async function outstandingByShop(shopIds: string[]) {
  const balances = await shopBalances(shopIds);
  return new Map([...balances.values()].filter((b) => Number(b.outstanding) > 0 || b.openItems > 0).map((b) => [b.id, { outstanding: b.outstanding, openInvoices: b.openItems }]));
}

const SHOP_SELECT = { id: true, name: true, ownerName: true, phone: true, address: true, city: true } as const;

/** Active shops matching a search (name, owner, city, phone). */
export async function searchShopsForDelivery(q: string): Promise<DeliveryShopOption[]> {
  await verifySession();
  const query = q.normalize("NFC").trim().slice(0, 100);
  const shops = await prisma.shop.findMany({
    where: {
      isActive: true,
      ...(query
        ? {
            OR: [
              { name: { contains: query, mode: "insensitive" } },
              { ownerName: { contains: query, mode: "insensitive" } },
              { city: { contains: query, mode: "insensitive" } },
              { phone: { contains: query } },
            ],
          }
        : {}),
    },
    orderBy: { name: "asc" },
    take: 20,
    select: SHOP_SELECT,
  });
  const balances = await outstandingByShop(shops.map((s) => s.id));
  return shops.map((s) => ({ ...s, ...(balances.get(s.id) ?? { outstanding: "0.00", openInvoices: 0 }) }));
}

export type DeliveryProductOption = {
  id: string;
  nameEn: string;
  nameSi: string | null;
  sku: string | null;
  unit: string;
  allowsDecimal: boolean;
  imageUrl: string | null;
  available: string;
  batches: number;
};

/**
 * Active products that have stock to deliver (Σ remaining of ACTIVE batches
 * > 0), searched by English or Sinhala name or code (FR-PROD-10).
 */
export async function searchProductsForDelivery(q: string): Promise<DeliveryProductOption[]> {
  await verifySession();
  const query = q.normalize("NFC").trim().slice(0, 100);
  const products = await prisma.product.findMany({
    where: {
      isActive: true,
      stockBatches: { some: { status: "ACTIVE", remainingQuantity: { gt: 0 } } },
      ...(query
        ? {
            OR: [
              { nameEn: { contains: query, mode: "insensitive" } },
              { nameSi: { contains: query, mode: "insensitive" } },
              { sku: { contains: query, mode: "insensitive" } },
            ],
          }
        : {}),
    },
    orderBy: { nameEn: "asc" },
    take: 30,
    select: { id: true, nameEn: true, nameSi: true, sku: true, imageUrl: true, unit: { select: { symbol: true, allowsDecimal: true } } },
  });
  const stock = await availableByProduct(products.map((p) => p.id));
  // Only products that still have stock to sell once pending orders' reservations are counted (T135).
  return products
    .filter((p) => (stock.get(p.id)?.available ?? ZERO).greaterThan(0))
    .map((p) => ({
      id: p.id,
      nameEn: p.nameEn,
      nameSi: p.nameSi,
      sku: p.sku,
      unit: p.unit.symbol,
      allowsDecimal: p.unit.allowsDecimal,
      imageUrl: p.imageUrl,
      available: (stock.get(p.id)?.available ?? ZERO).toString(),
      batches: stock.get(p.id)?.batches ?? 0,
    }));
}

/**
 * Per product: the stock that can still be sold (ACTIVE batches' remaining less what orders
 * waiting for delivery reserve, T135) and how many batches still have some.
 */
async function availableByProduct(productIds: string[]): Promise<Map<string, { available: Prisma.Decimal; batches: number }>> {
  if (productIds.length === 0) return new Map();
  const batches = await prisma.stockBatch.findMany({
    where: { productId: { in: productIds }, status: "ACTIVE", remainingQuantity: { gt: 0 } },
    select: { id: true, productId: true, remainingQuantity: true },
  });
  const reserved = await reservedByBatch(
    prisma,
    batches.map((b) => b.id),
  );
  const result = new Map<string, { available: Prisma.Decimal; batches: number }>();
  for (const b of batches) {
    const free = Prisma.Decimal.max(ZERO, b.remainingQuantity.minus(reserved.get(b.id) ?? ZERO));
    const entry = result.get(b.productId) ?? { available: ZERO, batches: 0 };
    result.set(b.productId, { available: entry.available.plus(free), batches: entry.batches + (free.greaterThan(0) ? 1 : 0) });
  }
  return result;
}

/**
 * A batch on the order form, with the prices a line from it starts with (lib/deliveries/rules.ts
 * priceDefaults). `available` is what this order can use; `reserved`, what other orders waiting for
 * delivery hold in it (T135).
 */
export type DeliveryBatch = SelectableBatch & { defaults: ReturnType<typeof priceDefaults>; reserved: string };

/**
 * Batches with stock for one product, each with its default selling and
 * retail price: the batch's own, else the product's last delivery (posted).
 * Available = the batch's remaining stock less what other orders waiting for
 * delivery reserve (T135). Editing a delivered invoice (editingId): what it
 * holds of a batch counts as available too (it goes back on saving); editing
 * an order waiting for delivery: its own reservation is not counted against it.
 * A batch the edited invoice holds is listed even when nothing else is left.
 */
export async function listDeliveryBatches(productId: string, editingId?: string): Promise<DeliveryBatch[]> {
  await verifySession();
  const editing = editingId && UUID_RE.test(editingId) ? await prisma.delivery.findUnique({ where: { id: editingId }, select: { id: true, fulfilmentStatus: true } }) : null;
  const held = editing ? await heldByInvoice(editing.id) : new Map<string, string>();
  const pendingEdit = editing?.fulfilmentStatus === "PENDING_DELIVERY";
  const all = await listSelectableBatches(productId, held.size > 0 ? "received" : "available");
  const reserved = await reservedByBatch(
    prisma,
    all.map((b) => b.id),
    pendingEdit ? editing!.id : undefined,
  );
  const batches = all
    .map((b) => {
      const own = held.has(b.id) && !pendingEdit ? availableForEdit(b.available, held.get(b.id)) : b.available;
      const taken = reserved.get(b.id) ?? ZERO;
      return { ...b, available: Prisma.Decimal.max(ZERO, new Prisma.Decimal(own).minus(taken)).toString(), reserved: taken.toString() };
    })
    .filter((b) => held.has(b.id) || (parseSignedFixed(b.available, 3)?.units ?? 0n) > 0n);
  if (batches.length === 0) return [];
  const last = await prisma.deliveryLine.findFirst({
    where: { productId, replacedAt: null, delivery: { status: "POSTED" } },
    orderBy: [{ delivery: { deliveryDate: "desc" } }, { delivery: { createdAt: "desc" } }, { lineNo: "desc" }],
    select: { distributorUnitPrice: true, shopRetailUnitPrice: true },
  });
  const lastPrices = last ? { distributorPrice: last.distributorUnitPrice.toFixed(2), retailPrice: last.shopRetailUnitPrice.toFixed(2) } : null;
  return batches.map((b) => ({ ...b, defaults: priceDefaults(b, lastPrices) }));
}

/** What a posted invoice's current lines hold, per batch (nothing for a voided invoice). */
async function heldByInvoice(deliveryId: string): Promise<Map<string, string>> {
  const lines = await prisma.deliveryLine.findMany({
    where: { deliveryId, replacedAt: null, delivery: { status: "POSTED" } },
    select: { batchId: true, quantity: true },
  });
  return heldByBatch(lines.map((l) => ({ batchId: l.batchId, quantity: l.quantity.toString() })));
}

export type DeliveryFormPrefill = {
  shop: DeliveryShopOption | null;
  products: {
    product: DeliveryProductOption;
    batches: DeliveryBatch[];
    allocations: { batchId: string; quantity: string; distributorPrice: string; retailPrice: string; saveAsBatchPrices: boolean }[];
  }[];
  invoiceNote: string;
  fromNumber: string | null;
};

/**
 * Context for /deliveries/new: today, an optional pre-selected shop (?shop=)
 * and, for corrections, the lines of a VOIDED invoice to start from (?from=),
 * limited to what the batches still hold.
 */
export async function getDeliveryFormContext(input: { shopId: string; fromId: string }) {
  await verifySession();
  const { timezone, currency } = await getBusinessContext();
  const today = calendarDateIn(timezone);
  const prefill: DeliveryFormPrefill = { shop: null, products: [], invoiceNote: "", fromNumber: null };

  let shopId = UUID_RE.test(input.shopId) ? input.shopId : "";
  if (UUID_RE.test(input.fromId)) {
    const from = await prisma.delivery.findUnique({
      where: { id: input.fromId },
      select: {
        invoiceNumber: true,
        status: true,
        shopId: true,
        invoiceNote: true,
        lines: { where: { replacedAt: null }, orderBy: { lineNo: "asc" }, select: { productId: true, batchId: true, quantity: true, distributorUnitPrice: true, shopRetailUnitPrice: true } },
      },
    });
    if (from && from.status === "VOIDED") {
      shopId = from.shopId;
      prefill.fromNumber = from.invoiceNumber;
      prefill.invoiceNote = from.invoiceNote ?? "";
      const productIds = [...new Set(from.lines.map((l) => l.productId))];
      const options = await productOptions(productIds);
      for (const productId of productIds) {
        const product = options.get(productId);
        if (!product) continue; // inactive or out of stock now
        const batches = await listDeliveryBatches(productId);
        const allocations = from.lines
          .filter((l) => l.productId === productId)
          .flatMap((l) => {
            const batch = batches.find((b) => b.id === l.batchId);
            if (!batch) return [];
            const quantity = Prisma.Decimal.min(l.quantity, new Prisma.Decimal(batch.available));
            // A correction keeps the voided invoice's own prices.
            return [
              {
                batchId: l.batchId,
                quantity: quantity.toString(),
                distributorPrice: l.distributorUnitPrice.toFixed(2),
                retailPrice: l.shopRetailUnitPrice.toFixed(2),
                saveAsBatchPrices: false,
              },
            ];
          });
        prefill.products.push({ product, batches, allocations });
      }
    }
  }
  if (shopId) {
    const shop = await prisma.shop.findUnique({ where: { id: shopId }, select: { ...SHOP_SELECT, isActive: true } });
    if (shop?.isActive) {
      const balance = (await outstandingByShop([shop.id])).get(shop.id) ?? { outstanding: "0.00", openInvoices: 0 };
      prefill.shop = { id: shop.id, name: shop.name, ownerName: shop.ownerName, phone: shop.phone, address: shop.address, city: shop.city, ...balance };
    }
  }
  return { today, currency, prefill };
}

/** Product options for a pre-filled form; "any" also keeps inactive or sold-out products (an edited invoice's own). */
async function productOptions(ids: string[], scope: "deliverable" | "any" = "deliverable"): Promise<Map<string, DeliveryProductOption>> {
  if (ids.length === 0) return new Map();
  const products = await prisma.product.findMany({
    where: { id: { in: ids }, ...(scope === "deliverable" ? { isActive: true, stockBatches: { some: { status: "ACTIVE", remainingQuantity: { gt: 0 } } } } : {}) },
    select: { id: true, nameEn: true, nameSi: true, sku: true, imageUrl: true, unit: { select: { symbol: true, allowsDecimal: true } } },
  });
  const stock = await availableByProduct(ids);
  return new Map(
    products.filter((p) => scope === "any" || (stock.get(p.id)?.available ?? ZERO).greaterThan(0)).map((p) => [
      p.id,
      {
        id: p.id,
        nameEn: p.nameEn,
        nameSi: p.nameSi,
        sku: p.sku,
        unit: p.unit.symbol,
        allowsDecimal: p.unit.allowsDecimal,
        imageUrl: p.imageUrl,
        available: (stock.get(p.id)?.available ?? ZERO).toString(),
        batches: stock.get(p.id)?.batches ?? 0,
      },
    ]),
  );
}

// =================================================================== edit ===

export type DeliveryEditInfo = {
  id: string;
  number: string;
  /** T134: the order number (null on invoices delivered directly before T134). */
  orderNumber: string | null;
  /** T134: an order waiting for delivery: it can be changed (no reason needed) and delivered. */
  pending: boolean;
  /** A delivered order: the day it was delivered (its order date can't move past it). */
  deliveredOn: string | null;
  revision: number;
  date: string;
  invoiceNote: string;
  internalNotes: string;
  total: string;
  paid: string;
  adjusted: string;
  /** Payments or balance reductions in force: the shop can't change (they belong to it). */
  shopLocked: boolean;
};

/**
 * The edit form of a posted invoice (T121): its shop, its current lines with
 * their own prices, every batch of those products that the invoice holds or
 * that has stock (each counting the invoice's own quantity as available), and
 * what is already paid. Null when there is no such invoice; voided -> "voided".
 */
export async function getDeliveryEditContext(id: string) {
  await verifySession();
  if (!UUID_RE.test(id)) return null;
  const { timezone, currency } = await getBusinessContext();
  const today = calendarDateIn(timezone);
  const d = await prisma.delivery.findUnique({
    where: { id },
    select: {
      id: true,
      invoiceNumber: true,
      orderNumber: true,
      fulfilmentStatus: true,
      deliveredOn: true,
      status: true,
      revision: true,
      shopId: true,
      deliveryDate: true,
      invoiceNote: true,
      internalNotes: true,
      totalAmount: true,
      paidAmount: true,
      adjustedAmount: true,
      lines: {
        where: { replacedAt: null },
        orderBy: { lineNo: "asc" },
        select: { productId: true, batchId: true, quantity: true, distributorUnitPrice: true, shopRetailUnitPrice: true },
      },
      _count: {
        select: {
          allocations: { where: { payment: { status: "POSTED" } } },
          adjustmentAllocations: { where: { adjustment: { reversedBy: { is: null } } } },
        },
      },
    },
  });
  if (!d) return null;
  if (d.status !== "POSTED") return { voided: true as const, number: d.orderNumber ?? d.invoiceNumber, order: Boolean(d.orderNumber), id: d.id };

  const productIds = [...new Set(d.lines.map((l) => l.productId))];
  const options = await productOptions(productIds, "any");
  const products: DeliveryFormPrefill["products"] = [];
  for (const productId of productIds) {
    const product = options.get(productId);
    if (!product) continue;
    const batches = await listDeliveryBatches(productId, d.id);
    const allocations = d.lines
      .filter((l) => l.productId === productId)
      .map((l) => ({
        batchId: l.batchId,
        quantity: l.quantity.toString(),
        distributorPrice: l.distributorUnitPrice.toFixed(2),
        retailPrice: l.shopRetailUnitPrice.toFixed(2),
        saveAsBatchPrices: false,
      }));
    // The product's stock as the form shows it: what is left plus what this invoice holds.
    const available = batches.reduce((sum, b) => sum.plus(b.available), ZERO).toString();
    products.push({ product: { ...product, available, batches: batches.length }, batches, allocations });
  }

  const shop = await prisma.shop.findUnique({ where: { id: d.shopId }, select: SHOP_SELECT });
  const balance = (await outstandingByShop([d.shopId])).get(d.shopId) ?? { outstanding: "0.00", openInvoices: 0 };
  const prefill: DeliveryFormPrefill = {
    shop: shop ? { id: shop.id, name: shop.name, ownerName: shop.ownerName, phone: shop.phone, address: shop.address, city: shop.city, ...balance } : null,
    products,
    invoiceNote: d.invoiceNote ?? "",
    fromNumber: null,
  };
  const invoice: DeliveryEditInfo = {
    id: d.id,
    number: d.invoiceNumber,
    orderNumber: d.orderNumber,
    pending: d.fulfilmentStatus === "PENDING_DELIVERY",
    deliveredOn: d.deliveredOn ? fromDbDate(d.deliveredOn) : null,
    revision: d.revision,
    date: fromDbDate(d.deliveryDate),
    invoiceNote: d.invoiceNote ?? "",
    internalNotes: d.internalNotes ?? "",
    total: d.totalAmount.toFixed(2),
    paid: d.paidAmount.toFixed(2),
    adjusted: d.adjustedAmount.toFixed(2),
    shopLocked: d._count.allocations > 0 || d._count.adjustmentAllocations > 0,
  };
  return { voided: false as const, today, currency, prefill, invoice };
}

// ======================================================= internal detail ===

/** The OWNER's view of a delivery: every batch allocation with its cost and profit. */
export async function getDelivery(id: string) {
  await verifySession();
  if (!UUID_RE.test(id)) return null;
  const delivery = await prisma.delivery.findUnique({
    where: { id },
    include: {
      shop: { select: { id: true, name: true, isActive: true } },
      createdBy: { select: { name: true } },
      voidedBy: { select: { name: true } },
      editedBy: { select: { name: true } },
      deliveredBy: { select: { name: true } },
      // Every revision's lines: the current ones are shown, all of them carry the stock history.
      lines: {
        orderBy: { lineNo: "asc" },
        include: {
          product: { select: { unit: { select: { symbol: true } } } },
          batch: { select: { id: true, batchNumber: true, supplier: { select: { name: true } }, purchaseLine: { select: { purchase: { select: { id: true, purchaseNumber: true } } } } } },
          stockMovements: { orderBy: { createdAt: "asc" }, select: { id: true, movementType: true, quantityChange: true, balanceAfter: true, movementDate: true, createdAt: true } },
        },
      },
      allocations: {
        orderBy: { payment: { createdAt: "asc" } },
        select: {
          amount: true,
          payment: {
            select: {
              id: true,
              receiptNumber: true,
              paymentDate: true,
              amount: true,
              method: true,
              reference: true,
              status: true,
              _count: { select: { allocations: true } },
            },
          },
        },
      },
      _count: { select: { adjustmentAllocations: { where: { adjustment: { reversedBy: { is: null } } } } } },
    },
  });
  if (!delivery) return null;
  const business = await getBusinessContext();
  const currentLines = delivery.lines.filter((l) => l.replacedAt === null);
  // Edit history (T121): one audit entry per edit, newest first.
  const edits = await prisma.auditLog.findMany({
    where: { entityType: "delivery", entityId: delivery.id, action: "delivery.edit" },
    orderBy: { occurredAt: "desc" },
    select: { id: true, occurredAt: true, reason: true, before: true, after: true, actor: { select: { name: true } } },
  });
  const field = (json: unknown, key: string) => (json && typeof json === "object" && key in json ? String((json as Record<string, unknown>)[key] ?? "") : "");

  const sharedPayments = delivery.allocations.filter((a) => a.payment.status === "POSTED" && a.payment._count.allocations > 1).map((a) => a.payment.receiptNumber);
  const voidBlock = deliveryVoidBlock({ status: delivery.status, sharedPayments, adjustments: delivery._count.adjustmentAllocations });

  const movements: { id: string; type: StockMovementType; change: string; after: string; day: string; at: string; batch: string; product: string }[] = [];
  for (const line of delivery.lines) {
    for (const m of line.stockMovements) {
      movements.push({
        id: m.id,
        type: m.movementType,
        change: m.quantityChange.toString(),
        after: m.balanceAfter.toString(),
        day: fromDbDate(m.movementDate),
        at: m.createdAt.toISOString(),
        batch: line.batch.batchNumber,
        product: line.productNameEnSnapshot,
      });
    }
  }
  movements.sort((a, b) => a.at.localeCompare(b.at));

  const cogs = delivery.cogsAmount;
  const profit = delivery.totalAmount.minus(cogs);
  const pending = delivery.status === "POSTED" && delivery.fulfilmentStatus === "PENDING_DELIVERY";
  // A pending order: what the shop owes now, before this order joins its balance (internal only).
  const shopOutstanding = pending ? ((await shopBalances([delivery.shopId])).get(delivery.shopId)?.outstanding ?? "0.00") : null;
  return {
    id: delivery.id,
    number: delivery.invoiceNumber,
    /** T134: the order number (null: delivered directly before T134). */
    orderNumber: delivery.orderNumber,
    /** T135: the day the order was collected (`date` is the sale date: the delivery day once delivered). */
    orderDate: delivery.orderDate ? fromDbDate(delivery.orderDate) : null,
    state: (delivery.orderNumber ? orderStateOf(delivery.status, delivery.fulfilmentStatus) : null) as OrderState | null,
    pending,
    delivered: delivery.deliveredAt
      ? { on: delivery.deliveredOn ? fromDbDate(delivery.deliveredOn) : "", at: delivery.deliveredAt.toISOString(), by: delivery.deliveredBy?.name ?? "" }
      : null,
    shopOutstanding,
    status: delivery.status,
    date: fromDbDate(delivery.deliveryDate),
    createdAt: delivery.createdAt.toISOString(),
    createdBy: delivery.createdBy.name,
    voided: delivery.voidedAt ? { at: delivery.voidedAt.toISOString(), by: delivery.voidedBy?.name ?? "", reason: delivery.voidReason ?? "" } : null,
    shop: {
      id: delivery.shop.id,
      currentName: delivery.shop.name,
      name: delivery.shopNameSnapshot,
      ownerName: delivery.shopOwnerNameSnapshot,
      phone: delivery.shopPhoneSnapshot,
      address: delivery.shopAddressSnapshot,
    },
    invoiceNote: delivery.invoiceNote,
    internalNotes: delivery.internalNotes,
    totals: {
      total: delivery.totalAmount.toFixed(2),
      cogs: cogs.toFixed(2),
      profit: profit.toFixed(2),
      shopProfit: delivery.shopPotentialProfit.toFixed(2),
      paid: delivery.paidAmount.toFixed(2),
      adjusted: delivery.adjustedAmount.toFixed(2),
      outstanding: delivery.status === "VOIDED" || pending ? "0.00" : delivery.totalAmount.minus(delivery.paidAmount).minus(delivery.adjustedAmount).toFixed(2),
      quantity: currentLines.reduce((sum, l) => sum.plus(l.quantity), ZERO).toString(),
      products: new Set(currentLines.map((l) => l.productId)).size,
    },
    paymentStatus: delivery.paymentStatus,
    lines: currentLines.map((l) => ({
      id: l.id,
      lineNo: l.lineNo,
      productId: l.productId,
      nameEn: l.productNameEnSnapshot,
      nameSi: l.productNameSiSnapshot,
      displayName: l.invoiceDisplayNameSnapshot,
      sku: l.skuSnapshot,
      unitName: l.unitNameSnapshot,
      unit: l.product.unit.symbol,
      batch: { id: l.batch.id, number: l.batch.batchNumber, supplier: l.batch.supplier.name, purchase: l.batch.purchaseLine.purchase },
      quantity: l.quantity.toString(),
      unitCost: l.unitCostSnapshot.toString(),
      recommendedPrice: l.recommendedUnitPriceSnapshot.toFixed(2),
      distributorPrice: l.distributorUnitPrice.toFixed(2),
      retailPrice: l.shopRetailUnitPrice.toFixed(2),
      lineTotal: l.lineTotal.toFixed(2),
      lineCost: l.lineCost.toFixed(2),
      profit: l.lineTotal.minus(l.lineCost).toFixed(2),
      shopProfit: l.shopPotentialProfit.toFixed(2),
    })),
    payments: delivery.allocations.map((a) => ({
      id: a.payment.id,
      number: a.payment.receiptNumber,
      date: fromDbDate(a.payment.paymentDate),
      amount: a.amount.toFixed(2),
      method: a.payment.method as PaymentMethod,
      reference: a.payment.reference,
      status: a.payment.status,
    })),
    movements,
    revision: delivery.revision,
    edited: delivery.editedAt ? { at: delivery.editedAt.toISOString(), by: delivery.editedBy?.name ?? "" } : null,
    history: edits.map((e) => ({
      id: e.id,
      at: e.occurredAt.toISOString(),
      by: e.actor?.name ?? "",
      reason: e.reason ?? "",
      fromRevision: field(e.before, "revision"),
      toRevision: field(e.after, "revision"),
      totalBefore: field(e.before, "total"),
      totalAfter: field(e.after, "total"),
      shopBefore: field(e.before, "shop"),
      shopAfter: field(e.after, "shop"),
      dateBefore: field(e.before, "date"),
      dateAfter: field(e.after, "date"),
    })),
    canEdit: delivery.status === "POSTED",
    canVoid: voidBlock === null,
    voidBlock: delivery.status === "VOIDED" ? null : voidBlock,
    currency: business.currency,
    timezone: business.timezone,
  };
}

export type DeliveryDetail = NonNullable<Awaited<ReturnType<typeof getDelivery>>>;

// ======================================================= customer invoice ===

export type CustomerInvoice = {
  number: string;
  date: string;
  /** When the invoice was recorded (ISO), shown with the business time zone. */
  issuedAt: string;
  timezone: string;
  status: RecordStatus;
  business: {
    name: string;
    address: string | null;
    phone: string | null;
    email: string | null;
    registrationNo: string | null;
    footerNote: string | null;
    logoUrl: string | null;
    signatoryName: string | null;
    signatoryTitle: string | null;
    receiptPaperMm: 58 | 80;
  };
  showShopProfit: boolean;
  shop: { name: string; ownerName: string | null; phone: string | null; address: string | null };
  lines: CustomerLine[];
  total: string;
  shopProfit: string;
  paid: string;
  adjusted: string;
  outstanding: string;
  /**
   * What the shop still owes on its earlier open items (invoices and balance
   * increases that come before this invoice, as they stand now), and that
   * plus this invoice's outstanding. Null for a voided invoice.
   */
  previousBalance: string | null;
  balanceDue: string | null;
  /**
   * T132: the payment summary of the delivery visit, from what was saved with
   * the invoice (what the shop owed before it, what it paid with it). Null on
   * older invoices (they print previousBalance / balanceDue) and when voided.
   */
  paymentSummary: { previous: string; total: string; payable: string; received: string; unpaid: string; final: string } | null;
  /** T134: the order number (null: delivered directly before T134). */
  orderNumber: string | null;
  /** T135: the day the order was collected (`date` is the invoice / delivery date). */
  orderDate: string | null;
  /** T134: an order not yet delivered has no sales invoice to hand over (its confirmation is printed instead). */
  pending: boolean;
  /** The day it was delivered (T134 orders), else null. */
  deliveredOn: string | null;
  /** How the money received at delivery was paid (T134), null when nothing was received. */
  paymentMethod: PaymentMethod | null;
  paymentStatus: PaymentStatus;
  note: string | null;
  currency: string;
};

/**
 * The shop-facing invoice (SRS 4.9, 7.5). Selects ONLY what the shop may see:
 * never buying price, batch cost, COGS, profit, batch, supplier or internal
 * notes (FR-INV-04, SRS 5.3).
 */
export async function getCustomerInvoice(id: string): Promise<CustomerInvoice | null> {
  await verifySession();
  if (!UUID_RE.test(id)) return null;
  const [delivery, settings, { currency, timezone }] = await Promise.all([
    prisma.delivery.findUnique({
      where: { id },
      select: {
        shopId: true,
        invoiceNumber: true,
        deliveryDate: true,
        createdAt: true,
        status: true,
        previousBalance: true,
        receivedAtDelivery: true,
        orderNumber: true,
        orderDate: true,
        fulfilmentStatus: true,
        deliveredOn: true,
        allocations: { orderBy: { payment: { createdAt: "asc" } }, select: { payment: { select: { method: true, paymentDate: true } } } },
        shopNameSnapshot: true,
        shopOwnerNameSnapshot: true,
        shopPhoneSnapshot: true,
        shopAddressSnapshot: true,
        totalAmount: true,
        shopPotentialProfit: true,
        paidAmount: true,
        adjustedAmount: true,
        paymentStatus: true,
        invoiceNote: true,
        lines: {
          where: { replacedAt: null }, // the current revision only
          orderBy: { lineNo: "asc" },
          select: {
            productId: true,
            invoiceDisplayNameSnapshot: true,
            productNameEnSnapshot: true,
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
      select: {
        businessName: true,
        addressLine: true,
        phone: true,
        email: true,
        registrationNo: true,
        invoiceFooterNote: true,
        logoUrl: true,
        showShopProfitOnInvoice: true,
        signatoryName: true,
        signatoryTitle: true,
        receiptPaperMm: true,
      },
    }),
    getBusinessContext(),
  ]);
  if (!delivery) return null;
  const voided = delivery.status === "VOIDED";
  const pending = delivery.fulfilmentStatus === "PENDING_DELIVERY";
  const outstanding = voided ? new Prisma.Decimal(0) : delivery.totalAmount.minus(delivery.paidAmount).minus(delivery.adjustedAmount);
  // The receipt taken when it was delivered (the first one dated that day).
  const deliveredDay = delivery.deliveredOn ?? delivery.deliveryDate;
  const visitPayment = delivery.allocations.find((a) => a.payment.paymentDate.getTime() === deliveredDay.getTime())?.payment ?? null;
  const previousBalance = voided || pending
    ? null
    : balanceBefore(await openShopItems(delivery.shopId), {
        day: fromDbDate(delivery.deliveryDate),
        createdAt: delivery.createdAt.toISOString(),
        number: delivery.invoiceNumber,
      });
  return {
    number: delivery.invoiceNumber,
    date: fromDbDate(delivery.deliveryDate),
    issuedAt: delivery.createdAt.toISOString(),
    timezone,
    status: delivery.status,
    business: {
      name: settings?.businessName ?? "Retail Distribution",
      address: settings?.addressLine ?? null,
      phone: settings?.phone ?? null,
      email: settings?.email ?? null,
      registrationNo: settings?.registrationNo ?? null,
      footerNote: settings?.invoiceFooterNote ?? null,
      logoUrl: settings?.logoUrl ?? null,
      signatoryName: settings?.signatoryName ?? null,
      signatoryTitle: settings?.signatoryTitle ?? null,
      receiptPaperMm: settings?.receiptPaperMm === 58 ? 58 : 80,
    },
    showShopProfit: settings?.showShopProfitOnInvoice ?? true,
    shop: { name: delivery.shopNameSnapshot, ownerName: delivery.shopOwnerNameSnapshot, phone: delivery.shopPhoneSnapshot, address: delivery.shopAddressSnapshot },
    lines: delivery.lines.map((l) => ({
      productId: l.productId,
      displayName: l.invoiceDisplayNameSnapshot,
      nameEn: l.productNameEnSnapshot,
      unit: l.unitNameSnapshot,
      unitSymbol: l.product.unit.symbol,
      quantity: l.quantity.toString(),
      distributorPrice: l.distributorUnitPrice.toFixed(2),
      retailPrice: l.shopRetailUnitPrice.toFixed(2),
      lineTotal: l.lineTotal.toFixed(2),
      shopProfit: l.shopPotentialProfit.toFixed(2),
      batch: l.batch.batchNumber,
    })),
    total: delivery.totalAmount.toFixed(2),
    shopProfit: delivery.shopPotentialProfit.toFixed(2),
    paid: delivery.paidAmount.toFixed(2),
    adjusted: delivery.adjustedAmount.toFixed(2),
    outstanding: outstanding.toFixed(2),
    previousBalance,
    balanceDue: previousBalance === null ? null : outstanding.plus(previousBalance).toFixed(2),
    paymentSummary:
      voided || delivery.previousBalance === null || delivery.receivedAtDelivery === null
        ? null
        : deliveryPaymentSummary({ previous: delivery.previousBalance.toFixed(2), total: delivery.totalAmount.toFixed(2), received: delivery.receivedAtDelivery.toFixed(2) }),
    orderNumber: delivery.orderNumber,
    orderDate: delivery.orderDate ? fromDbDate(delivery.orderDate) : null,
    pending,
    deliveredOn: delivery.deliveredOn ? fromDbDate(delivery.deliveredOn) : null,
    paymentMethod: delivery.receivedAtDelivery && delivery.receivedAtDelivery.greaterThan(0) ? (visitPayment?.method ?? null) : null,
    paymentStatus: delivery.paymentStatus,
    note: delivery.invoiceNote,
    currency,
  };
}

// ======================================================== shop history ===

/** Recent deliveries for a shop page: invoice, date, products and quantities, total, payment. */
export async function getShopDeliveryHistory(shopId: string, take = 10) {
  await verifySession();
  if (!UUID_RE.test(shopId)) return { rows: [], total: 0 };
  const [deliveries, total] = await Promise.all([
    prisma.delivery.findMany({
      where: { shopId },
      orderBy: [{ deliveryDate: "desc" }, { createdAt: "desc" }],
      take,
      select: {
        id: true,
        invoiceNumber: true,
        orderNumber: true,
        fulfilmentStatus: true,
        deliveryDate: true,
        totalAmount: true,
        paidAmount: true,
        adjustedAmount: true,
        paymentStatus: true,
        status: true,
        lines: {
          where: { replacedAt: null },
          orderBy: { lineNo: "asc" },
          select: { productId: true, productNameEnSnapshot: true, quantity: true, product: { select: { unit: { select: { symbol: true } } } } },
        },
      },
    }),
    prisma.delivery.count({ where: { shopId } }),
  ]);
  const rows = deliveries.map((d) => {
    const products = new Map<string, { name: string; quantity: Prisma.Decimal; unit: string }>();
    for (const l of d.lines) {
      const p = products.get(l.productId) ?? { name: l.productNameEnSnapshot, quantity: ZERO, unit: l.product.unit.symbol };
      p.quantity = p.quantity.plus(l.quantity);
      products.set(l.productId, p);
    }
    return {
      id: d.id,
      number: d.invoiceNumber,
      orderNumber: d.orderNumber,
      pending: d.status === "POSTED" && d.fulfilmentStatus === "PENDING_DELIVERY",
      date: fromDbDate(d.deliveryDate),
      products: [...products.values()].map((p) => ({ name: p.name, quantity: p.quantity.toString(), unit: p.unit })),
      total: d.totalAmount.toFixed(2),
      outstanding: d.status === "VOIDED" || d.fulfilmentStatus === "PENDING_DELIVERY" ? "0.00" : d.totalAmount.minus(d.paidAmount).minus(d.adjustedAmount).toFixed(2),
      paymentStatus: d.paymentStatus,
      status: d.status,
    };
  });
  return { rows, total };
}

/** Products that appear on at least one invoice (product filter on /invoices). */
export async function listDeliveredProductOptions() {
  await verifySession();
  return prisma.product.findMany({
    where: { deliveryLines: { some: { replacedAt: null } } },
    orderBy: { nameEn: "asc" },
    take: 500,
    select: { id: true, nameEn: true, sku: true },
  });
}
