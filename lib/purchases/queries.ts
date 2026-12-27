import "server-only";

import { verifySession } from "@/lib/auth/dal";
import { getBusinessContext } from "@/lib/business-context";
import { Prisma } from "@/lib/generated/prisma/client";
import type { PaymentStatus, PurchaseStatus } from "@/lib/generated/prisma/enums";
import { PAGE_SIZE, type RawSearchParams, first } from "@/lib/list-params";
import { prisma } from "@/lib/prisma";
import { calendarDateIn, fromDbDate, toDbDate, isCalendarDay } from "@/lib/time";
import { paidBeforeOf } from "./posting";
import { type PurchaseFacts, PURCHASE_STATUS_LABEL } from "./rules";

/** Purchase queries (owner-facing). Every export verifies the session. */

const STATUSES = Object.keys(PURCHASE_STATUS_LABEL) as PurchaseStatus[];
const SORTS = ["date", "total", "reference"] as const;
type PurchaseSort = (typeof SORTS)[number];
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type PurchaseListParams = {
  q: string;
  supplier: string;
  status: PurchaseStatus | "";
  /** How it was paid (committed purchases): credit, partial, paid (by payments) or already paid before the ERP (T122). */
  payment: PurchasePaymentFilter;
  from: string;
  to: string;
  sort: PurchaseSort;
  dir: "asc" | "desc";
  page: number;
};

export const PURCHASE_PAYMENT_FILTERS = ["credit", "partial", "paid", "already-paid"] as const;
export type PurchasePaymentFilter = (typeof PURCHASE_PAYMENT_FILTERS)[number] | "";

export function parsePurchaseListParams(raw: RawSearchParams): PurchaseListParams {
  const status = first(raw, "status") as PurchaseStatus;
  const sort = first(raw, "sort") as PurchaseSort;
  const dir = first(raw, "dir");
  const from = first(raw, "from");
  const to = first(raw, "to");
  const supplier = first(raw, "supplier");
  return {
    q: first(raw, "q").normalize("NFC").trim().slice(0, 100),
    supplier: UUID_RE.test(supplier) ? supplier : "",
    status: STATUSES.includes(status) ? status : "",
    payment: (PURCHASE_PAYMENT_FILTERS as readonly string[]).includes(first(raw, "payment")) ? (first(raw, "payment") as PurchasePaymentFilter) : "",
    from: isCalendarDay(from) ? from : "",
    to: isCalendarDay(to) ? to : "",
    sort: SORTS.includes(sort) ? sort : "date",
    dir: dir === "asc" || dir === "desc" ? dir : sort === "reference" ? "asc" : "desc",
    page: Math.min(Math.max(Number.parseInt(first(raw, "page"), 10) || 1, 1), 10_000),
  };
}

export type PurchaseRow = {
  id: string;
  number: string;
  supplierName: string;
  supplierInvoiceRef: string | null;
  date: string;
  lines: number;
  orderedQuantity: string;
  receivedQuantity: string;
  total: string;
  paymentStatus: PaymentStatus;
  /** Settled (fully or the rest) as already paid before the ERP (T122). */
  alreadyPaid: boolean;
  status: PurchaseStatus;
};

export async function listPurchases(params: PurchaseListParams) {
  await verifySession();
  const and: Prisma.PurchaseWhereInput[] = [];
  if (params.q) {
    and.push({
      OR: [
        { purchaseNumber: { contains: params.q, mode: "insensitive" } },
        { supplierInvoiceRef: { contains: params.q, mode: "insensitive" } },
        { supplier: { name: { contains: params.q, mode: "insensitive" } } },
      ],
    });
  }
  if (params.supplier) and.push({ supplierId: params.supplier });
  if (params.status) and.push({ status: params.status });
  if (params.payment) {
    const paidBefore = { type: "PAID_BEFORE_SYSTEM" as const, status: "POSTED" as const };
    and.push({ status: { in: ["ORDERED", "PARTIALLY_RECEIVED", "RECEIVED"] } });
    if (params.payment === "credit") and.push({ paymentStatus: "UNPAID" });
    if (params.payment === "partial") and.push({ paymentStatus: "PARTIALLY_PAID" });
    if (params.payment === "paid") and.push({ paymentStatus: "PAID", adjustments: { none: paidBefore } });
    if (params.payment === "already-paid") and.push({ adjustments: { some: paidBefore } });
  }
  if (params.from) and.push({ purchaseDate: { gte: toDbDate(params.from) } });
  if (params.to) and.push({ purchaseDate: { lte: toDbDate(params.to) } });
  const where: Prisma.PurchaseWhereInput = { AND: and };

  const orderBy: Prisma.PurchaseOrderByWithRelationInput[] =
    params.sort === "total"
      ? [{ totalAmount: params.dir }, { createdAt: "desc" }]
      : params.sort === "reference"
        ? [{ purchaseNumber: params.dir }]
        : [{ purchaseDate: params.dir }, { createdAt: params.dir }];

  const total = await prisma.purchase.count({ where });
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(params.page, pageCount);
  const purchases = await prisma.purchase.findMany({
    where,
    orderBy,
    skip: (page - 1) * PAGE_SIZE,
    take: PAGE_SIZE,
    select: {
      id: true,
      purchaseNumber: true,
      supplierInvoiceRef: true,
      purchaseDate: true,
      totalAmount: true,
      paymentStatus: true,
      status: true,
      supplier: { select: { name: true } },
      _count: { select: { adjustments: { where: { type: "PAID_BEFORE_SYSTEM", status: "POSTED" } } } },
    },
  });
  const sums = await prisma.purchaseLine.groupBy({
    by: ["purchaseId"],
    where: { purchaseId: { in: purchases.map((p) => p.id) } },
    _sum: { quantity: true, receivedQuantity: true, closedQuantity: true },
    _count: true,
  });
  const byId = new Map(sums.map((row) => [row.purchaseId, row]));
  const rows: PurchaseRow[] = purchases.map((p) => {
    const s = byId.get(p.id);
    return {
      id: p.id,
      number: p.purchaseNumber,
      supplierName: p.supplier.name,
      supplierInvoiceRef: p.supplierInvoiceRef,
      date: fromDbDate(p.purchaseDate),
      lines: s?._count ?? 0,
      orderedQuantity: (s?._sum.quantity ?? new Prisma.Decimal(0)).toString(),
      receivedQuantity: (s?._sum.receivedQuantity ?? new Prisma.Decimal(0)).toString(),
      total: p.totalAmount.toFixed(2),
      paymentStatus: p.paymentStatus,
      alreadyPaid: p._count.adjustments > 0,
      status: p.status,
    };
  });
  return { rows, total, pageCount };
}

export async function getSupplierFilterOptions() {
  await verifySession();
  return prisma.supplier.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true, isActive: true } });
}

/** Facts used by the workflow rules (receipts and GRNs). */
export async function getPurchaseFacts(
  db: Prisma.TransactionClient | typeof prisma,
  id: string,
): Promise<(PurchaseFacts & { paidAmount: Prisma.Decimal; adjustedAmount: Prisma.Decimal }) | null> {
  const purchase = await db.purchase.findUnique({
    where: { id },
    select: { status: true, paidAmount: true, adjustedAmount: true, _count: { select: { grns: true } } },
  });
  if (!purchase) return null;
  const [received, activeGrns] = await Promise.all([
    db.purchaseLine.count({ where: { purchaseId: id, OR: [{ receivedQuantity: { gt: 0 } }, { closedQuantity: { gt: 0 } }] } }),
    db.goodsReceivedNote.count({ where: { purchaseId: id, status: { not: "VOIDED" } } }),
  ]);
  return {
    status: purchase.status,
    hasReceipts: received > 0,
    hasGrns: purchase._count.grns > 0,
    hasActiveGrns: activeGrns > 0,
    paidAmount: purchase.paidAmount,
    adjustedAmount: purchase.adjustedAmount,
  };
}

export async function getPurchase(id: string) {
  await verifySession();
  const purchase = await prisma.purchase.findUnique({
    where: { id },
    include: {
      supplier: { select: { id: true, name: true, contactPerson: true, phone: true, email: true, address: true, isActive: true } },
      createdBy: { select: { name: true } },
      voidedBy: { select: { name: true } },
      lines: {
        orderBy: { lineNo: "asc" },
        include: {
          batch: { select: { batchNumber: true, status: true } },
          product: { select: { id: true, nameEn: true, unit: { select: { symbol: true } } } },
        },
      },
      allocations: {
        include: {
          supplierPayment: { select: { id: true, paymentNumber: true, paymentDate: true, amount: true, method: true, reference: true, status: true } },
        },
      },
      grns: { orderBy: { receivedAt: "desc" }, select: { id: true, grnNumber: true, status: true, receivedAt: true } },
    },
  });
  if (!purchase) return null;
  const facts = await getPurchaseFacts(prisma, id);
  const outstanding = purchase.totalAmount.minus(purchase.paidAmount).minus(purchase.adjustedAmount);
  // "Already paid" before the ERP (T122): part of the adjusted amount, shown on its own (not a supplier credit).
  const paidBefore = await paidBeforeOf(prisma, id);

  return {
    id: purchase.id,
    number: purchase.purchaseNumber,
    status: purchase.status,
    paymentStatus: purchase.paymentStatus,
    date: fromDbDate(purchase.purchaseDate),
    supplierInvoiceRef: purchase.supplierInvoiceRef,
    notes: purchase.notes,
    supplier: purchase.supplier,
    total: purchase.totalAmount.toFixed(2),
    paid: purchase.paidAmount.toFixed(2),
    paidBefore: paidBefore.toFixed(2),
    adjusted: purchase.adjustedAmount.minus(paidBefore).toFixed(2), // supplier credits (GRN shortages, rejections...)
    outstanding: purchase.status === "DRAFT" || purchase.status === "CANCELLED" ? "0.00" : outstanding.toFixed(2),
    createdBy: purchase.createdBy.name,
    createdAt: purchase.createdAt.toISOString(),
    updatedAt: purchase.updatedAt.toISOString(),
    cancellation:
      purchase.status === "CANCELLED" && purchase.voidedAt
        ? { at: purchase.voidedAt.toISOString(), by: purchase.voidedBy?.name ?? "", reason: purchase.voidReason ?? "" }
        : null,
    lines: purchase.lines.map((line) => ({
      id: line.id,
      lineNo: line.lineNo,
      productId: line.productId,
      productExists: Boolean(line.product),
      // Snapshots: what the product was called when this purchase was saved.
      nameEn: line.productNameEnSnapshot,
      nameSi: line.productNameSiSnapshot,
      sku: line.skuSnapshot,
      unitName: line.unitNameSnapshot,
      unitSymbol: line.product.unit.symbol,
      quantity: line.quantity.toString(),
      receivedQuantity: line.receivedQuantity.toString(),
      closedQuantity: line.closedQuantity.toString(),
      unitCost: line.unitCost.toString(),
      recommendedRetailPrice: line.recommendedRetailPrice ? line.recommendedRetailPrice.toFixed(2) : null,
      lineTotal: line.lineTotal.toFixed(2),
      batch: line.batch,
    })),
    payments: purchase.allocations.map((allocation) => ({
      id: allocation.supplierPayment.id,
      number: allocation.supplierPayment.paymentNumber,
      date: fromDbDate(allocation.supplierPayment.paymentDate),
      amount: allocation.amount.toFixed(2),
      method: allocation.supplierPayment.method,
      reference: allocation.supplierPayment.reference,
      status: allocation.supplierPayment.status,
    })),
    grns: purchase.grns.map((grn) => ({ id: grn.id, number: grn.grnNumber, status: grn.status, receivedAt: grn.receivedAt.toISOString() })),
    facts: facts ?? { status: purchase.status, hasReceipts: false, hasGrns: false, hasActiveGrns: false },
  };
}
export type PurchaseDetail = NonNullable<Awaited<ReturnType<typeof getPurchase>>>;

/** Suppliers offered in the form: active ones, plus the purchase's current supplier. */
export async function getPurchaseFormOptions(currentSupplierId?: string) {
  await verifySession();
  const [suppliers, { timezone }] = await Promise.all([
    prisma.supplier.findMany({
      where: { OR: [{ isActive: true }, ...(currentSupplierId ? [{ id: currentSupplierId }] : [])] },
      orderBy: { name: "asc" },
      select: { id: true, name: true, isActive: true },
    }),
    getBusinessContext(),
  ]);
  return { suppliers, today: calendarDateIn(timezone) };
}

/** Lines of an editable purchase, shaped for the form. */
export async function getPurchaseForEdit(id: string) {
  await verifySession();
  const purchase = await prisma.purchase.findUnique({
    where: { id },
    include: {
      lines: {
        orderBy: { lineNo: "asc" },
        include: {
          product: {
            select: {
              id: true,
              nameEn: true,
              nameSi: true,
              sku: true,
              isActive: true,
              unit: { select: { symbol: true, allowsDecimal: true } },
            },
          },
        },
      },
    },
  });
  if (!purchase) return null;
  return {
    id: purchase.id,
    number: purchase.purchaseNumber,
    status: purchase.status,
    supplierId: purchase.supplierId,
    purchaseDate: fromDbDate(purchase.purchaseDate),
    supplierInvoiceRef: purchase.supplierInvoiceRef ?? "",
    notes: purchase.notes ?? "",
    paid: purchase.paidAmount.toFixed(2),
    alreadyPaid: (await paidBeforeOf(prisma, purchase.id)).greaterThan(0),
    lines: purchase.lines.map((line) => ({
      product: {
        id: line.product.id,
        nameEn: line.product.nameEn,
        nameSi: line.product.nameSi,
        sku: line.product.sku,
        unit: line.product.unit.symbol,
        allowsDecimal: line.product.unit.allowsDecimal,
        lastUnitCost: null,
        lastRetailPrice: null,
      },
      quantity: line.quantity.toString(),
      unitCost: line.unitCost.toString(),
      recommendedRetailPrice: line.recommendedRetailPrice ? line.recommendedRetailPrice.toFixed(2) : "",
    })),
  };
}
export type PurchaseForEdit = NonNullable<Awaited<ReturnType<typeof getPurchaseForEdit>>>;
