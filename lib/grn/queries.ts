import "server-only";

import { verifySession } from "@/lib/auth/dal";
import { getBusinessContext } from "@/lib/business-context";
import { Prisma } from "@/lib/generated/prisma/client";
import type { GrnStatus } from "@/lib/generated/prisma/enums";
import { grnLineVoidable } from "@/lib/inventory/rules";
import { PAGE_SIZE, type RawSearchParams, first } from "@/lib/list-params";
import { prisma } from "@/lib/prisma";
import { calendarDateIn, fromDbDate, utcToZonedLocal, zonedDayRange, isCalendarDay } from "@/lib/time";

/** GRN queries (owner-facing, internal documents). Every export verifies the session. */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ZERO = new Prisma.Decimal(0);

export type GrnListParams = { q: string; supplier: string; status: GrnStatus | ""; from: string; to: string; page: number };

export function parseGrnListParams(raw: RawSearchParams): GrnListParams {
  const status = first(raw, "status") as GrnStatus;
  const supplier = first(raw, "supplier");
  return {
    q: first(raw, "q").normalize("NFC").trim().slice(0, 100),
    supplier: UUID_RE.test(supplier) ? supplier : "",
    status: status === "CONFIRMED" || status === "VOIDED" ? status : "",
    from: isCalendarDay(first(raw, "from")) ? first(raw, "from") : "",
    to: isCalendarDay(first(raw, "to")) ? first(raw, "to") : "",
    page: Math.min(Math.max(Number.parseInt(first(raw, "page"), 10) || 1, 1), 10_000),
  };
}

export type GrnRow = {
  id: string;
  number: string;
  purchaseId: string;
  purchaseNumber: string;
  supplierName: string;
  receivedAt: string;
  createdAt: string;
  products: number;
  received: string;
  accepted: string;
  status: GrnStatus;
};

export async function listGrns(params: GrnListParams) {
  await verifySession();
  const { timezone } = await getBusinessContext();
  const and: Prisma.GoodsReceivedNoteWhereInput[] = [];
  if (params.q) {
    and.push({
      OR: [
        { grnNumber: { contains: params.q, mode: "insensitive" } },
        { purchase: { purchaseNumber: { contains: params.q, mode: "insensitive" } } },
        { deliveryReference: { contains: params.q, mode: "insensitive" } },
      ],
    });
  }
  if (params.supplier) and.push({ supplierId: params.supplier });
  if (params.status) and.push({ status: params.status });
  if (params.from) and.push({ receivedAt: { gte: zonedDayRange(params.from, timezone).start } });
  if (params.to) and.push({ receivedAt: { lt: zonedDayRange(params.to, timezone).end } });
  const where: Prisma.GoodsReceivedNoteWhereInput = { AND: and };

  const total = await prisma.goodsReceivedNote.count({ where });
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(params.page, pageCount);
  const grns = await prisma.goodsReceivedNote.findMany({
    where,
    orderBy: [{ receivedAt: "desc" }, { createdAt: "desc" }],
    skip: (page - 1) * PAGE_SIZE,
    take: PAGE_SIZE,
    select: {
      id: true,
      grnNumber: true,
      receivedAt: true,
      createdAt: true,
      status: true,
      purchase: { select: { id: true, purchaseNumber: true } },
      supplier: { select: { name: true } },
    },
  });
  const sums = await prisma.grnLine.groupBy({
    by: ["grnId"],
    where: { grnId: { in: grns.map((g) => g.id) } },
    _sum: { quantityReceived: true, quantityAccepted: true },
    _count: true,
  });
  const byId = new Map(sums.map((s) => [s.grnId, s]));
  const rows: GrnRow[] = grns.map((g) => {
    const s = byId.get(g.id);
    return {
      id: g.id,
      number: g.grnNumber ?? "Draft",
      purchaseId: g.purchase.id,
      purchaseNumber: g.purchase.purchaseNumber,
      supplierName: g.supplier.name,
      receivedAt: g.receivedAt.toISOString(),
      createdAt: g.createdAt.toISOString(),
      products: s?._count ?? 0,
      received: (s?._sum.quantityReceived ?? ZERO).toString(),
      accepted: (s?._sum.quantityAccepted ?? ZERO).toString(),
      status: g.status,
    };
  });
  return { rows, total, pageCount };
}

export async function getGrn(id: string) {
  await verifySession();
  const grn = await prisma.goodsReceivedNote.findUnique({
    where: { id },
    include: {
      purchase: { select: { id: true, purchaseNumber: true, purchaseDate: true, supplierInvoiceRef: true, status: true } },
      supplier: { select: { id: true, name: true, contactPerson: true, phone: true, address: true, registrationNo: true } },
      receivedBy: { select: { name: true } },
      voidedBy: { select: { name: true } },
      lines: {
        orderBy: { lineNo: "asc" },
        include: {
          purchaseLine: { select: { quantity: true } },
          batch: { select: { id: true, batchNumber: true, remainingQuantity: true, initialQuantity: true } },
          product: { select: { unit: { select: { symbol: true } } } },
        },
      },
      purchaseAdjustments: { orderBy: { createdAt: "asc" }, select: { id: true, type: true, amount: true, status: true, reason: true } },
    },
  });
  if (!grn) return null;
  const business = await getBusinessContext();

  const totals = grn.lines.reduce(
    (t, l) => ({
      received: t.received.plus(l.quantityReceived),
      accepted: t.accepted.plus(l.quantityAccepted),
      damaged: t.damaged.plus(l.quantityDamaged),
      rejected: t.rejected.plus(l.quantityRejected),
      acceptedValue: t.acceptedValue.plus(l.acceptedValue),
    }),
    { received: ZERO, accepted: ZERO, damaged: ZERO, rejected: ZERO, acceptedValue: ZERO },
  );
  // Voiding needs the accepted stock still to be in its batches, unchanged by later stock movements.
  const blockingBatches = grn.lines
    .filter((l) => !grnLineVoidable({ accepted: l.quantityAccepted.toString(), remaining: l.batch.remainingQuantity.toString(), initial: l.batch.initialQuantity.toString() }))
    .map((l) => l.batch.batchNumber);

  return {
    id: grn.id,
    number: grn.grnNumber ?? "Draft",
    status: grn.status,
    receivedAt: grn.receivedAt.toISOString(),
    confirmedAt: grn.confirmedAt?.toISOString() ?? null,
    createdAt: grn.createdAt.toISOString(),
    receivedBy: grn.receivedBy.name,
    deliveryReference: grn.deliveryReference,
    notes: grn.notes,
    purchase: {
      id: grn.purchase.id,
      number: grn.purchase.purchaseNumber,
      date: fromDbDate(grn.purchase.purchaseDate),
      supplierInvoiceRef: grn.purchase.supplierInvoiceRef,
      status: grn.purchase.status,
    },
    supplier: grn.supplier,
    businessName: business.businessName,
    currency: business.currency,
    timezone: business.timezone,
    lines: grn.lines.map((l) => ({
      id: l.id,
      lineNo: l.lineNo,
      nameEn: l.productNameEnSnapshot,
      nameSi: l.productNameSiSnapshot,
      sku: l.skuSnapshot,
      unit: l.product.unit.symbol,
      batchNumber: l.batch.batchNumber,
      ordered: l.purchaseLine.quantity.toString(),
      expected: l.quantityExpected.toString(),
      received: l.quantityReceived.toString(),
      accepted: l.quantityAccepted.toString(),
      damaged: l.quantityDamaged.toString(),
      rejected: l.quantityRejected.toString(),
      short: l.quantityShort.toString(),
      closesLine: l.closesLine,
      unitCost: l.unitCost.toString(),
      acceptedValue: l.acceptedValue.toFixed(2),
      note: l.discrepancyNote,
    })),
    totals: {
      received: totals.received.toString(),
      accepted: totals.accepted.toString(),
      damaged: totals.damaged.toString(),
      rejected: totals.rejected.toString(),
      acceptedValue: totals.acceptedValue.toFixed(2),
    },
    adjustments: grn.purchaseAdjustments.map((a) => ({ ...a, amount: a.amount.toFixed(2) })),
    voided: grn.status === "VOIDED" && grn.voidedAt ? { at: grn.voidedAt.toISOString(), by: grn.voidedBy?.name ?? "", reason: grn.voidReason ?? "" } : null,
    voidBlockedBy: blockingBatches,
  };
}
export type GrnDetail = NonNullable<Awaited<ReturnType<typeof getGrn>>>;

/** Purchases goods can be received against: ordered, with something still outstanding. */
export async function listReceivablePurchases(query: string) {
  await verifySession();
  const q = query.normalize("NFC").trim().slice(0, 100);
  const purchases = await prisma.purchase.findMany({
    where: {
      status: { in: ["ORDERED", "PARTIALLY_RECEIVED"] },
      ...(q
        ? {
            OR: [
              { purchaseNumber: { contains: q, mode: "insensitive" } },
              { supplierInvoiceRef: { contains: q, mode: "insensitive" } },
              { supplier: { name: { contains: q, mode: "insensitive" } } },
            ],
          }
        : {}),
    },
    orderBy: [{ purchaseDate: "asc" }, { createdAt: "asc" }],
    take: 50,
    select: {
      id: true,
      purchaseNumber: true,
      purchaseDate: true,
      supplierInvoiceRef: true,
      status: true,
      supplier: { select: { name: true } },
      lines: { select: { quantity: true, receivedQuantity: true, closedQuantity: true } },
    },
  });
  return purchases.map((p) => {
    const outstanding = p.lines.filter((l) => l.quantity.minus(l.receivedQuantity).minus(l.closedQuantity).greaterThan(0));
    return {
      id: p.id,
      number: p.purchaseNumber,
      date: fromDbDate(p.purchaseDate),
      supplierInvoiceRef: p.supplierInvoiceRef,
      status: p.status,
      supplierName: p.supplier.name,
      lines: p.lines.length,
      outstandingLines: outstanding.length,
    };
  });
}

/** A purchase prepared for the GRN form: supplier details and lines with outstanding quantities. */
export async function getPurchaseForReceiving(id: string) {
  await verifySession();
  const purchase = await prisma.purchase.findUnique({
    where: { id },
    select: {
      id: true,
      purchaseNumber: true,
      purchaseDate: true,
      supplierInvoiceRef: true,
      status: true,
      supplier: { select: { id: true, name: true, contactPerson: true, phone: true, address: true } },
      lines: {
        orderBy: { lineNo: "asc" },
        select: {
          id: true,
          quantity: true,
          receivedQuantity: true,
          closedQuantity: true,
          unitCost: true,
          recommendedUnitPrice: true,
          recommendedRetailPrice: true,
          productNameEnSnapshot: true,
          productNameSiSnapshot: true,
          skuSnapshot: true,
          batch: { select: { batchNumber: true } },
          product: { select: { unit: { select: { symbol: true, allowsDecimal: true } } } },
        },
      },
    },
  });
  if (!purchase) return null;
  const { timezone } = await getBusinessContext();
  return {
    id: purchase.id,
    number: purchase.purchaseNumber,
    date: fromDbDate(purchase.purchaseDate),
    supplierInvoiceRef: purchase.supplierInvoiceRef,
    status: purchase.status,
    supplier: purchase.supplier,
    nowLocal: utcToZonedLocal(new Date(), timezone),
    today: calendarDateIn(timezone),
    lines: purchase.lines.map((l) => ({
      id: l.id,
      nameEn: l.productNameEnSnapshot,
      nameSi: l.productNameSiSnapshot,
      sku: l.skuSnapshot,
      unit: l.product.unit.symbol,
      allowsDecimal: l.product.unit.allowsDecimal,
      batchNumber: l.batch?.batchNumber ?? null,
      ordered: l.quantity.toString(),
      received: l.receivedQuantity.toString(),
      closed: l.closedQuantity.toString(),
      remaining: l.quantity.minus(l.receivedQuantity).minus(l.closedQuantity).toString(),
      unitCost: l.unitCost.toString(),
      sellingPrice: l.recommendedUnitPrice.toFixed(2),
      retailPrice: l.recommendedRetailPrice ? l.recommendedRetailPrice.toFixed(2) : null,
    })),
  };
}
export type PurchaseForReceiving = NonNullable<Awaited<ReturnType<typeof getPurchaseForReceiving>>>;
