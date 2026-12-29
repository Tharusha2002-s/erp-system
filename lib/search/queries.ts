import "server-only";

import { verifySession } from "@/lib/auth/dal";
import { sqlTable } from "@/lib/db/sql";
import { ADJUSTMENT_TYPE_LABEL, PAYMENT_STATUS_LABEL } from "@/lib/finance/rules";
import { formatCalendarDate, formatMoney, formatQuantity } from "@/lib/format";
import type { GrnStatus, PaymentStatus, PurchaseStatus, RecordStatus } from "@/lib/generated/prisma/enums";
import { type OrderState, orderStateOf } from "@/lib/orders/rules";
import { ADJUSTMENT_REASON_LABEL, BATCH_STATE_LABEL, type BatchState, batchStateOf } from "@/lib/inventory/rules";
import { prisma } from "@/lib/prisma";
import { fromDbDate } from "@/lib/time";
import {
  GROUP_LABEL,
  GROUP_LIMIT,
  RECORD_MIN_LENGTH,
  type SearchGroup,
  type SearchGroupKey,
  type SearchItem,
  type SearchStatus,
  escapeLike,
  normalizeQuery,
  orderGroups,
  phoneDigits,
  rankBy,
} from "./rules";

/**
 * Global search over the business records (T128). One entry point for the
 * header search box: every group is a small bounded query (TAKE candidates,
 * ranked in code, GROUP_LIMIT shown), run in parallel. Numbers and codes have
 * unique indexes; names use the existing name indexes. Read-only, owner only
 * (the session is checked first), and nothing here shows buying costs or profit.
 */

const TAKE = 20;
const ci = (q: string) => ({ contains: q, mode: "insensitive" as const });
const date = (value: Date) => formatCalendarDate(fromDbDate(value));
const join = (...parts: (string | null | undefined | false)[]) => parts.filter(Boolean).join(" · ");

const ACTIVE: SearchStatus = { label: "Active", tone: "good" };
const INACTIVE: SearchStatus = { label: "Inactive", tone: "neutral" };
const VOIDED: SearchStatus = { label: "Voided", tone: "void" };
const COMPLETED: SearchStatus = { label: "Completed", tone: "good" };

const PAYMENT_TONE: Record<PaymentStatus, SearchStatus["tone"]> = { PAID: "good", PARTIALLY_PAID: "warning", UNPAID: "critical" };
const PURCHASE_STATUS: Record<PurchaseStatus, SearchStatus> = {
  DRAFT: { label: "Draft", tone: "neutral" },
  ORDERED: { label: "Ordered", tone: "warning" },
  PARTIALLY_RECEIVED: { label: "Partially received", tone: "warning" },
  RECEIVED: { label: "Received", tone: "good" },
  CANCELLED: { label: "Cancelled", tone: "void" },
};
const GRN_STATUS: Record<GrnStatus, SearchStatus> = {
  DRAFT: { label: "Draft", tone: "neutral" },
  CONFIRMED: { label: "Confirmed", tone: "good" },
  VOIDED,
};
const ORDER_STATUS: Record<OrderState, SearchStatus> = {
  PENDING_DELIVERY: { label: "Pending delivery", tone: "warning" },
  DELIVERED: { label: "Delivered", tone: "good" },
  CANCELLED: { label: "Cancelled", tone: "void" },
};
const BATCH_TONE: Record<BatchState, SearchStatus["tone"]> = { PENDING: "neutral", IN_STOCK: "good", DEPLETED: "neutral", VOIDED: "void" };

const recordStatus = (status: RecordStatus) => (status === "VOIDED" ? VOIDED : COMPLETED);
const invoiceStatus = (status: RecordStatus, payment: PaymentStatus): SearchStatus =>
  status === "VOIDED" ? VOIDED : { label: PAYMENT_STATUS_LABEL[payment], tone: PAYMENT_TONE[payment] };

/** Shops and suppliers whose phone has these digits, however the number was written ("077 123-4567"). */
async function phoneMatches(digits: string | null): Promise<{ shops: string[]; suppliers: string[] }> {
  if (!digits) return { shops: [], suppliers: [] };
  const like = `%${digits}%`; // digits only: no LIKE wildcards can come from the query
  const rows = await prisma.$queryRaw<{ kind: "shop" | "supplier"; id: string }[]>`
    (SELECT 'shop' AS kind, id::text AS id FROM ${sqlTable("shops")}
      WHERE phone IS NOT NULL AND regexp_replace(phone, '[^0-9]', '', 'g') LIKE ${like} LIMIT ${TAKE})
    UNION ALL
    (SELECT 'supplier' AS kind, id::text AS id FROM ${sqlTable("suppliers")}
      WHERE phone IS NOT NULL AND regexp_replace(phone, '[^0-9]', '', 'g') LIKE ${like} LIMIT ${TAKE})`;
  return {
    shops: rows.filter((r) => r.kind === "shop").map((r) => r.id),
    suppliers: rows.filter((r) => r.kind === "supplier").map((r) => r.id),
  };
}

function group(key: SearchGroupKey, candidates: number, items: SearchItem[], allHref?: string): SearchGroup {
  // "View all" when the module's list has more than fit here.
  return { key, label: GROUP_LABEL[key], items, ...(allHref && candidates > GROUP_LIMIT ? { allHref } : {}) };
}

/**
 * Records matching `query`, grouped and in display order (empty groups
 * dropped). Queries shorter than RECORD_MIN_LENGTH return nothing.
 */
export async function searchRecords(query: string): Promise<SearchGroup[]> {
  await verifySession();
  const q = normalizeQuery(query);
  if (q.length < RECORD_MIN_LENGTH) return [];
  const like = escapeLike(q); // % and _ typed by the owner are literal characters, not wildcards
  const upper = escapeLike(q.toUpperCase());
  const all = (path: string) => `${path}?q=${encodeURIComponent(q)}`;
  const phones = phoneMatches(phoneDigits(q));

  const [products, categories, expenseCategories, shops, suppliers, invoices, purchases, grns, batches, shopPayments, supplierPayments, balanceAdjustments, stockAdjustments, expenses, orders] =
    await Promise.all([
      prisma.product.findMany({
        where: { OR: [{ nameEn: ci(like) }, { nameSi: { contains: like } }, { sku: { contains: upper } }] },
        orderBy: [{ isActive: "desc" }, { nameEn: "asc" }],
        take: TAKE,
        select: { id: true, nameEn: true, nameSi: true, sku: true, isActive: true, category: { select: { name: true } } },
      }),
      prisma.category.findMany({
        where: { name: ci(like) },
        orderBy: { name: "asc" },
        take: TAKE,
        select: { id: true, name: true, isActive: true, _count: { select: { products: true } } },
      }),
      prisma.expenseCategory.findMany({
        where: { name: ci(like) },
        orderBy: { name: "asc" },
        take: TAKE,
        select: { id: true, name: true, isActive: true },
      }),
      phones.then(({ shops: ids }) =>
        prisma.shop.findMany({
          where: {
            OR: [
              { name: ci(like) },
              { ownerName: ci(like) },
              { phone: { contains: like } },
              { address: ci(like) },
              { city: ci(like) },
              { email: ci(like) },
              ...(ids.length ? [{ id: { in: ids } }] : []),
            ],
          },
          orderBy: [{ isActive: "desc" }, { name: "asc" }],
          take: TAKE,
          select: { id: true, name: true, ownerName: true, phone: true, address: true, city: true, isActive: true },
        }),
      ),
      phones.then(({ suppliers: ids }) =>
        prisma.supplier.findMany({
          where: {
            OR: [
              { name: ci(like) },
              { contactPerson: ci(like) },
              { phone: { contains: like } },
              { email: ci(like) },
              { registrationNo: ci(like) },
              ...(ids.length ? [{ id: { in: ids } }] : []),
            ],
          },
          orderBy: [{ isActive: "desc" }, { name: "asc" }],
          take: TAKE,
          select: { id: true, name: true, contactPerson: true, phone: true, isActive: true },
        }),
      ),
      prisma.delivery.findMany({
        where: { invoiceNumber: ci(like) },
        orderBy: [{ deliveryDate: "desc" }, { createdAt: "desc" }],
        take: TAKE,
        select: { id: true, invoiceNumber: true, shopNameSnapshot: true, deliveryDate: true, totalAmount: true, status: true, paymentStatus: true },
      }),
      prisma.purchase.findMany({
        where: { OR: [{ purchaseNumber: ci(like) }, { supplierInvoiceRef: ci(like) }] },
        orderBy: [{ purchaseDate: "desc" }, { createdAt: "desc" }],
        take: TAKE,
        select: { id: true, purchaseNumber: true, supplierInvoiceRef: true, purchaseDate: true, totalAmount: true, status: true, supplier: { select: { name: true } } },
      }),
      prisma.goodsReceivedNote.findMany({
        where: { OR: [{ grnNumber: ci(like) }, { deliveryReference: ci(like) }] },
        orderBy: { receivedAt: "desc" },
        take: TAKE,
        select: { id: true, grnNumber: true, deliveryReference: true, status: true, supplier: { select: { name: true } }, purchase: { select: { purchaseNumber: true } } },
      }),
      prisma.stockBatch.findMany({
        where: { batchNumber: ci(like) },
        orderBy: { createdAt: "desc" },
        take: TAKE,
        select: { id: true, batchNumber: true, status: true, remainingQuantity: true, product: { select: { nameEn: true, unit: { select: { symbol: true } } } } },
      }),
      prisma.customerPayment.findMany({
        where: { OR: [{ receiptNumber: ci(like) }, { reference: ci(like) }] },
        orderBy: [{ paymentDate: "desc" }, { createdAt: "desc" }],
        take: TAKE,
        select: { id: true, receiptNumber: true, reference: true, paymentDate: true, amount: true, status: true, shop: { select: { name: true } } },
      }),
      prisma.supplierPayment.findMany({
        where: { OR: [{ paymentNumber: ci(like) }, { reference: ci(like) }] },
        orderBy: [{ paymentDate: "desc" }, { createdAt: "desc" }],
        take: TAKE,
        select: { id: true, paymentNumber: true, reference: true, paymentDate: true, amount: true, status: true, supplier: { select: { name: true } } },
      }),
      prisma.shopBalanceAdjustment.findMany({
        where: { adjustmentNumber: ci(like) },
        orderBy: [{ adjustmentDate: "desc" }, { createdAt: "desc" }],
        take: TAKE,
        select: { id: true, adjustmentNumber: true, adjustmentDate: true, type: true, amount: true, shopNameSnapshot: true, reversedBy: { select: { id: true } } },
      }),
      prisma.stockAdjustment.findMany({
        where: { adjustmentNumber: ci(like) },
        orderBy: [{ adjustmentDate: "desc" }, { createdAt: "desc" }],
        take: TAKE,
        select: {
          id: true,
          adjustmentNumber: true,
          adjustmentDate: true,
          reason: true,
          quantityChange: true,
          batch: { select: { product: { select: { nameEn: true, unit: { select: { symbol: true } } } } } },
          reversedBy: { select: { id: true } },
        },
      }),
      prisma.expense.findMany({
        where: { OR: [{ expenseNumber: ci(like) }, { reference: ci(like) }, { payee: ci(like) }, { description: ci(like) }] },
        orderBy: [{ expenseDate: "desc" }, { createdAt: "desc" }],
        take: TAKE,
        select: { id: true, expenseNumber: true, description: true, payee: true, reference: true, expenseDate: true, amount: true, status: true, category: { select: { name: true } } },
      }),
      prisma.delivery.findMany({
        where: { orderNumber: ci(like) },
        orderBy: [{ deliveryDate: "desc" }, { createdAt: "desc" }],
        take: TAKE,
        select: { id: true, orderNumber: true, invoiceNumber: true, shopNameSnapshot: true, deliveryDate: true, totalAmount: true, status: true, fulfilmentStatus: true },
      }),
    ]);

  const payments = [
    ...shopPayments.map((p) => ({ number: p.receiptNumber, reference: p.reference, on: p.paymentDate, item: shopPaymentItem(p) })),
    ...supplierPayments.map((p) => ({ number: p.paymentNumber, reference: p.reference, on: p.paymentDate, item: supplierPaymentItem(p) })),
  ].sort((a, b) => b.on.getTime() - a.on.getTime());

  const adjustments = [
    ...balanceAdjustments.map((a) => ({
      number: a.adjustmentNumber,
      on: a.adjustmentDate,
      item: {
        key: `shop-adjustment:${a.id}`,
        title: a.adjustmentNumber,
        subtitle: join("Shop balance", ADJUSTMENT_TYPE_LABEL[a.type], a.shopNameSnapshot, date(a.adjustmentDate), formatMoney(a.amount)),
        ...(a.reversedBy ? { status: { label: "Reversed", tone: "void" as const } } : {}),
        href: `/payments/adjustments/${a.id}`,
      },
    })),
    ...stockAdjustments.map((a) => ({
      number: a.adjustmentNumber,
      on: a.adjustmentDate,
      item: {
        key: `stock-adjustment:${a.id}`,
        title: a.adjustmentNumber,
        subtitle: join(
          "Stock",
          ADJUSTMENT_REASON_LABEL[a.reason],
          a.batch.product.nameEn,
          `${a.quantityChange.isNegative() ? "" : "+"}${formatQuantity(a.quantityChange)} ${a.batch.product.unit.symbol}`,
          date(a.adjustmentDate),
        ),
        ...(a.reversedBy ? { status: { label: "Reversed", tone: "void" as const } } : {}),
        href: `/inventory/adjustments/${a.id}`,
      },
    })),
  ].sort((a, b) => b.on.getTime() - a.on.getTime());

  const categoryRows = [
    ...categories.map((c) => ({
      name: c.name,
      item: {
        key: `category:${c.id}`,
        title: c.name,
        subtitle: join("Product category", `${c._count.products} product${c._count.products === 1 ? "" : "s"}`),
        ...(c.isActive ? {} : { status: INACTIVE }),
        href: `/products?category=${c.id}`,
      },
    })),
    ...expenseCategories.map((c) => ({
      name: c.name,
      item: { key: `expense-category:${c.id}`, title: c.name, subtitle: "Expense category", ...(c.isActive ? {} : { status: INACTIVE }), href: `/expenses?category=${c.id}` },
    })),
  ];

  return orderGroups([
    group(
      "products",
      products.length,
      rankBy(products, (p) => [p.nameEn, p.nameSi, p.sku], q).map((p) => ({
        key: `product:${p.id}`,
        title: p.nameEn,
        ...(p.sku ? { reference: p.sku } : {}),
        subtitle: join(p.nameSi, p.category?.name),
        status: p.isActive ? ACTIVE : INACTIVE,
        href: `/products/${p.id}`,
      })),
      all("/products"),
    ),
    group("categories", categoryRows.length, rankBy(categoryRows, (c) => [c.name], q).map((c) => c.item)),
    group(
      "shops",
      shops.length,
      rankBy(shops, (s) => [s.name, s.ownerName, s.phone, s.city, s.address], q).map((s) => ({
        key: `shop:${s.id}`,
        title: s.name,
        subtitle: join(s.ownerName, s.phone, s.city ?? s.address),
        status: s.isActive ? ACTIVE : INACTIVE,
        href: `/shops/${s.id}`,
      })),
      all("/shops"),
    ),
    group(
      "suppliers",
      suppliers.length,
      rankBy(suppliers, (s) => [s.name, s.contactPerson, s.phone], q).map((s) => ({
        key: `supplier:${s.id}`,
        title: s.name,
        subtitle: join(s.contactPerson, s.phone),
        status: s.isActive ? ACTIVE : INACTIVE,
        href: `/suppliers/${s.id}`,
      })),
      all("/suppliers"),
    ),
    group(
      "invoices",
      invoices.length,
      rankBy(invoices, (d) => [d.invoiceNumber], q).map((d) => ({
        key: `invoice:${d.id}`,
        title: d.invoiceNumber,
        subtitle: join(d.shopNameSnapshot, date(d.deliveryDate), formatMoney(d.totalAmount)),
        status: invoiceStatus(d.status, d.paymentStatus),
        href: `/deliveries/${d.id}`,
      })),
      all("/invoices"),
    ),
    group(
      "orders",
      orders.length,
      rankBy(orders, (o) => [o.orderNumber ?? ""], q).map((o) => ({
        key: `order:${o.id}`,
        title: o.orderNumber ?? o.invoiceNumber,
        subtitle: join(o.shopNameSnapshot, date(o.deliveryDate), o.invoiceNumber, formatMoney(o.totalAmount)),
        status: ORDER_STATUS[orderStateOf(o.status, o.fulfilmentStatus)],
        href: `/deliveries/${o.id}`,
      })),
      `/orders?status=all&q=${encodeURIComponent(q)}`,
    ),
    group(
      "purchases",
      purchases.length,
      rankBy(purchases, (p) => [p.purchaseNumber, p.supplierInvoiceRef], q).map((p) => ({
        key: `purchase:${p.id}`,
        title: p.purchaseNumber,
        subtitle: join(p.supplier.name, p.supplierInvoiceRef && `Supplier ref ${p.supplierInvoiceRef}`, date(p.purchaseDate), formatMoney(p.totalAmount)),
        status: PURCHASE_STATUS[p.status],
        href: `/purchases/${p.id}`,
      })),
      all("/purchases"),
    ),
    group(
      "grns",
      grns.length,
      rankBy(grns, (g) => [g.grnNumber, g.deliveryReference], q).map((g) => ({
        key: `grn:${g.id}`,
        title: g.grnNumber ?? "Draft GRN",
        subtitle: join(g.supplier.name, g.purchase.purchaseNumber, g.deliveryReference && `Delivery ref ${g.deliveryReference}`),
        status: GRN_STATUS[g.status],
        href: `/grn/${g.id}`,
      })),
      all("/grn"),
    ),
    group(
      "batches",
      batches.length,
      rankBy(batches, (b) => [b.batchNumber], q).map((b) => {
        const state = batchStateOf(b.status, b.remainingQuantity.toString());
        return {
          key: `batch:${b.id}`,
          title: b.batchNumber,
          subtitle: join(b.product.nameEn, `${formatQuantity(b.remainingQuantity)} ${b.product.unit.symbol} left`),
          status: { label: BATCH_STATE_LABEL[state], tone: BATCH_TONE[state] },
          href: `/inventory/batches/${b.id}`,
        };
      }),
      all("/inventory/batches"),
    ),
    group("payments", payments.length, rankBy(payments, (p) => [p.number, p.reference], q).map((p) => p.item)),
    group("adjustments", adjustments.length, rankBy(adjustments, (a) => [a.number], q).map((a) => a.item)),
    group(
      "expenses",
      expenses.length,
      rankBy(expenses, (e) => [e.expenseNumber, e.reference, e.payee, e.description], q).map((e) => ({
        key: `expense:${e.id}`,
        title: e.expenseNumber,
        subtitle: join(e.description, e.category.name, e.payee, date(e.expenseDate), formatMoney(e.amount)),
        status: recordStatus(e.status),
        href: `/expenses/${e.id}`,
      })),
      all("/expenses"),
    ),
  ]);
}

type PaymentRow = { id: string; reference: string | null; paymentDate: Date; amount: { toString(): string }; status: RecordStatus };

function shopPaymentItem(p: PaymentRow & { receiptNumber: string; shop: { name: string } }): SearchItem {
  return {
    key: `shop-payment:${p.id}`,
    title: p.receiptNumber,
    subtitle: join("Shop payment", p.shop.name, p.reference && `Ref ${p.reference}`, date(p.paymentDate), formatMoney(p.amount)),
    status: recordStatus(p.status),
    href: `/payments/received/${p.id}`,
  };
}

function supplierPaymentItem(p: PaymentRow & { paymentNumber: string; supplier: { name: string } }): SearchItem {
  return {
    key: `supplier-payment:${p.id}`,
    title: p.paymentNumber,
    subtitle: join("Supplier payment", p.supplier.name, p.reference && `Ref ${p.reference}`, date(p.paymentDate), formatMoney(p.amount)),
    status: recordStatus(p.status),
    href: `/payments/supplier-payments/${p.id}`,
  };
}
