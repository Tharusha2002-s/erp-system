import "server-only";

import { cache } from "react";
import { verifySession } from "@/lib/auth/dal";
import { getBusinessContext } from "@/lib/business-context";
import { sqlTable } from "@/lib/db/sql";
import { Prisma } from "@/lib/generated/prisma/client";
import type { StockAdjustmentReason, StockMovementType } from "@/lib/generated/prisma/enums";
import { PAGE_SIZE, type RawSearchParams, first } from "@/lib/list-params";
import { prisma } from "@/lib/prisma";
import { calendarDateIn, fromDbDate, toDbDate, zonedDayRange, isCalendarDay } from "@/lib/time";
import { type BatchState, type StockStatus, batchStateOf, movementKindOf } from "./rules";

/**
 * Inventory queries (owner-facing: they include buying costs). Every export
 * verifies the session. Quantities and money leave as strings so no float
 * ever touches them.
 *
 * Stock value = SUM over batches of round(remaining x batch unit cost, 2)
 * (FR-STK-07), so each batch's shown value adds up exactly to every total.
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ZERO = new Prisma.Decimal(0);
const str = (value: unknown) => (value === null || value === undefined ? "0" : String(value));
const like = (q: string) => `%${q.replace(/[\\%_]/g, "\\$&")}%`;
const pageOf = (raw: RawSearchParams) => Math.min(Math.max(Number.parseInt(first(raw, "page"), 10) || 1, 1), 10_000);
const idParam = (raw: RawSearchParams, key: string) => (UUID_RE.test(first(raw, key)) ? first(raw, key) : "");
const dayParam = (raw: RawSearchParams, key: string) => (isCalendarDay(first(raw, key)) ? first(raw, key) : "");
const search = (raw: RawSearchParams) => first(raw, "q").normalize("NFC").trim().slice(0, 100);

// ================================================================ summary ===

export type InventorySummary = {
  activeProducts: number;
  available: string;
  value: string;
  batchesInStock: number;
  depletedBatches: number;
  pendingBatches: number;
  lowStock: number;
  outOfStock: number;
  /** Batches whose remaining quantity differs from the sum of their movements (should always be 0). */
  unreconciled: number;
};

export const getInventorySummary = cache(async (): Promise<InventorySummary> => {
  await verifySession();
  const [[batches], [alerts], [ledger], activeProducts] = await Promise.all([
    prisma.$queryRaw<{ available: unknown; value: unknown; in_stock: number; depleted: number; pending: number }[]>`
      SELECT COALESCE(SUM(remaining_quantity) FILTER (WHERE status = 'ACTIVE'), 0) AS available,
             COALESCE(SUM(ROUND(remaining_quantity * unit_cost, 2)) FILTER (WHERE status = 'ACTIVE'), 0) AS value,
             COUNT(*) FILTER (WHERE status = 'ACTIVE' AND remaining_quantity > 0)::int AS in_stock,
             COUNT(*) FILTER (WHERE status = 'ACTIVE' AND remaining_quantity = 0)::int AS depleted,
             COUNT(*) FILTER (WHERE status = 'PENDING_RECEIPT')::int AS pending
      FROM ${sqlTable("stock_batches")}`,
    prisma.$queryRaw<{ low: number; out: number }[]>`
      WITH stock AS (
        SELECT p.minimum_stock AS minimum, COALESCE(SUM(b.remaining_quantity) FILTER (WHERE b.status = 'ACTIVE'), 0) AS available
        FROM ${sqlTable("products")} p
        LEFT JOIN ${sqlTable("stock_batches")} b ON b.product_id = p.id
        WHERE p.is_active
        GROUP BY p.id
      )
      SELECT COUNT(*) FILTER (WHERE available > 0 AND available <= minimum)::int AS low,
             COUNT(*) FILTER (WHERE available <= 0)::int AS out
      FROM stock`,
    prisma.$queryRaw<{ unreconciled: number }[]>`
      SELECT COUNT(*)::int AS unreconciled
      FROM ${sqlTable("stock_batches")} b
      LEFT JOIN (SELECT batch_id, SUM(quantity_change) AS total FROM ${sqlTable("stock_movements")} GROUP BY batch_id) m ON m.batch_id = b.id
      WHERE b.remaining_quantity <> COALESCE(m.total, 0)`,
    prisma.product.count({ where: { isActive: true } }),
  ]);
  return {
    activeProducts,
    available: str(batches.available),
    value: new Prisma.Decimal(str(batches.value)).toFixed(2),
    batchesInStock: batches.in_stock,
    depletedBatches: batches.depleted,
    pendingBatches: batches.pending,
    lowStock: alerts.low,
    outOfStock: alerts.out,
    unreconciled: ledger.unreconciled,
  };
});

// ========================================================= product stock ===

export type StockFilter = "" | "in" | "low" | "out" | "alerts";
export type ProductStockSort = "name" | "available" | "value" | "urgency";
export type ProductStockParams = {
  q: string;
  category: string;
  stock: StockFilter;
  status: "active" | "inactive" | "all";
  sort: ProductStockSort;
  dir: "asc" | "desc";
  page: number;
};

export function parseProductStockParams(raw: RawSearchParams, defaults: Partial<ProductStockParams> = {}): ProductStockParams {
  const stock = first(raw, "stock") as StockFilter;
  const status = first(raw, "status");
  const sort = first(raw, "sort") as ProductStockSort;
  const dir = first(raw, "dir");
  return {
    q: search(raw),
    category: idParam(raw, "category"),
    stock: ["in", "low", "out", "alerts"].includes(stock) ? stock : (defaults.stock ?? ""),
    status: status === "inactive" || status === "all" ? status : "active",
    sort: ["name", "available", "value", "urgency"].includes(sort) ? sort : (defaults.sort ?? "name"),
    dir: dir === "asc" || dir === "desc" ? dir : (defaults.dir ?? "asc"),
    page: pageOf(raw),
  };
}

export type ProductStockRow = {
  id: string;
  nameEn: string;
  nameSi: string | null;
  sku: string | null;
  category: string | null;
  unit: string;
  allowsDecimal: boolean;
  isActive: boolean;
  available: string;
  batches: number;
  value: string;
  reorderLevel: string;
  status: StockStatus;
};

/** Per-product stock (FR-PROD-16) with search, filters, sorting and paging. `limit: null` returns every row (reports). */
async function queryProductStock(params: ProductStockParams, limit: number | null) {
  const where: Prisma.Sql[] = [];
  if (params.status === "active") where.push(Prisma.sql`p.is_active`);
  if (params.status === "inactive") where.push(Prisma.sql`NOT p.is_active`);
  if (params.category) where.push(Prisma.sql`p.category_id = ${params.category}::uuid`);
  if (params.q) {
    const pattern = like(params.q);
    where.push(Prisma.sql`(p.product_name_en ILIKE ${pattern} OR p.product_name_si ILIKE ${pattern} OR p.sku ILIKE ${pattern})`);
  }
  const stockWhere =
    params.stock === "in"
      ? Prisma.sql`WHERE stock_status = 'IN_STOCK'`
      : params.stock === "low"
        ? Prisma.sql`WHERE stock_status = 'LOW_STOCK'`
        : params.stock === "out"
          ? Prisma.sql`WHERE stock_status = 'OUT_OF_STOCK'`
          : params.stock === "alerts"
            ? Prisma.sql`WHERE stock_status <> 'IN_STOCK'`
            : Prisma.empty;
  const dir = params.dir === "desc" ? Prisma.sql`DESC` : Prisma.sql`ASC`;
  const order =
    params.sort === "urgency"
      ? Prisma.sql`ORDER BY (stock_status = 'OUT_OF_STOCK') DESC, available - minimum ASC, lower(name_en) ASC`
      : params.sort === "available"
        ? Prisma.sql`ORDER BY available ${dir}, name_en ASC`
        : params.sort === "value"
          ? Prisma.sql`ORDER BY value ${dir}, name_en ASC`
          : Prisma.sql`ORDER BY lower(name_en) ${dir}, id`;
  const page = limit === null ? Prisma.sql`LIMIT 5000` : Prisma.sql`LIMIT ${limit} OFFSET ${(params.page - 1) * limit}`;

  const rows = await prisma.$queryRaw<
    {
      id: string;
      name_en: string;
      name_si: string | null;
      sku: string | null;
      category: string | null;
      unit: string;
      allows_decimal: boolean;
      is_active: boolean;
      minimum: unknown;
      available: unknown;
      batches: number;
      value: unknown;
      stock_status: StockStatus;
      total: number;
    }[]
  >`
    WITH stock AS (
      SELECT p.id, p.product_name_en AS name_en, p.product_name_si AS name_si, p.sku, p.is_active,
             p.minimum_stock AS minimum, c.name AS category, u.symbol AS unit, u.allows_decimal,
             COALESCE(SUM(b.remaining_quantity) FILTER (WHERE b.status = 'ACTIVE'), 0) AS available,
             COUNT(b.id) FILTER (WHERE b.status = 'ACTIVE' AND b.remaining_quantity > 0)::int AS batches,
             COALESCE(SUM(ROUND(b.remaining_quantity * b.unit_cost, 2)) FILTER (WHERE b.status = 'ACTIVE'), 0) AS value
      FROM ${sqlTable("products")} p
      JOIN ${sqlTable("units")} u ON u.id = p.unit_id
      LEFT JOIN ${sqlTable("categories")} c ON c.id = p.category_id
      LEFT JOIN ${sqlTable("stock_batches")} b ON b.product_id = p.id
      ${where.length ? Prisma.sql`WHERE ${Prisma.join(where, " AND ")}` : Prisma.empty}
      GROUP BY p.id, c.name, u.symbol, u.allows_decimal
    ), classified AS (
      SELECT *, CASE WHEN available <= 0 THEN 'OUT_OF_STOCK'
                     WHEN available <= minimum THEN 'LOW_STOCK'
                     ELSE 'IN_STOCK' END AS stock_status
      FROM stock
    )
    SELECT *, (COUNT(*) OVER ())::int AS total
    FROM classified
    ${stockWhere}
    ${order}
    ${page}`;

  return {
    total: rows[0]?.total ?? 0,
    rows: rows.map(
      (r): ProductStockRow => ({
        id: r.id,
        nameEn: r.name_en,
        nameSi: r.name_si,
        sku: r.sku,
        category: r.category,
        unit: r.unit,
        allowsDecimal: r.allows_decimal,
        isActive: r.is_active,
        available: str(r.available),
        batches: r.batches,
        value: new Prisma.Decimal(str(r.value)).toFixed(2),
        reorderLevel: str(r.minimum),
        status: r.stock_status,
      }),
    ),
  };
}

export async function listProductStock(params: ProductStockParams) {
  await verifySession();
  let result = await queryProductStock(params, PAGE_SIZE);
  const pageCount = Math.max(1, Math.ceil(result.total / PAGE_SIZE));
  // Page beyond the end (e.g. after filtering): show the last page instead.
  if (result.rows.length === 0 && result.total > 0 && params.page > pageCount) {
    result = await queryProductStock({ ...params, page: pageCount }, PAGE_SIZE);
  }
  return { ...result, pageCount, page: Math.min(params.page, pageCount) };
}

// ===================================================== product inventory ===

export async function getProductInventory(id: string) {
  await verifySession();
  const product = await prisma.product.findUnique({
    where: { id },
    select: {
      id: true,
      nameEn: true,
      nameSi: true,
      sku: true,
      isActive: true,
      minimumStock: true,
      imageUrl: true,
      category: { select: { name: true } },
      unit: { select: { name: true, symbol: true, allowsDecimal: true } },
      stockBatches: {
        orderBy: [{ firstReceivedAt: { sort: "desc", nulls: "last" } }, { createdAt: "desc" }],
        select: {
          id: true,
          batchNumber: true,
          status: true,
          initialQuantity: true,
          remainingQuantity: true,
          unitCost: true,
          recommendedRetailPrice: true,
          firstReceivedAt: true,
          supplier: { select: { id: true, name: true } },
          purchaseLine: { select: { quantity: true, purchase: { select: { id: true, purchaseNumber: true, status: true } } } },
        },
      },
    },
  });
  if (!product) return null;

  let available = ZERO;
  let value = ZERO;
  const batches = product.stockBatches.map((b) => {
    const batchValue = b.remainingQuantity.times(b.unitCost).toDecimalPlaces(2);
    if (b.status === "ACTIVE") {
      available = available.plus(b.remainingQuantity);
      value = value.plus(batchValue);
    }
    return {
      id: b.id,
      number: b.batchNumber,
      state: batchStateOf(b.status, b.remainingQuantity.toString()),
      ordered: b.purchaseLine.quantity.toString(),
      initial: b.initialQuantity.toString(),
      remaining: b.remainingQuantity.toString(),
      unitCost: b.unitCost.toString(),
      retailPrice: b.recommendedRetailPrice ? b.recommendedRetailPrice.toFixed(2) : null,
      value: batchValue.toFixed(2),
      receivedAt: b.firstReceivedAt?.toISOString() ?? null,
      supplier: b.supplier,
      purchase: { id: b.purchaseLine.purchase.id, number: b.purchaseLine.purchase.purchaseNumber, cancelled: b.purchaseLine.purchase.status === "CANCELLED" },
    };
  });

  return {
    id: product.id,
    nameEn: product.nameEn,
    nameSi: product.nameSi,
    sku: product.sku,
    isActive: product.isActive,
    imageUrl: product.imageUrl,
    category: product.category?.name ?? null,
    unit: product.unit,
    reorderLevel: product.minimumStock.toString(),
    available: available.toString(),
    value: value.toFixed(2),
    batchesInStock: batches.filter((b) => b.state === "IN_STOCK").length,
    batches,
  };
}
export type ProductInventory = NonNullable<Awaited<ReturnType<typeof getProductInventory>>>;

// ================================================================ batches ===

export type BatchStateFilter = "" | "in_stock" | "depleted" | "pending" | "voided";
export type BatchListParams = {
  q: string;
  supplier: string;
  product: string;
  state: BatchStateFilter;
  from: string;
  to: string;
  sort: "received" | "number" | "remaining";
  dir: "asc" | "desc";
  page: number;
};

export function parseBatchListParams(raw: RawSearchParams): BatchListParams {
  const state = first(raw, "state") as BatchStateFilter;
  const sort = first(raw, "sort") as BatchListParams["sort"];
  const dir = first(raw, "dir");
  return {
    q: search(raw),
    supplier: idParam(raw, "supplier"),
    product: idParam(raw, "product"),
    state: ["in_stock", "depleted", "pending", "voided"].includes(state) ? state : "",
    from: dayParam(raw, "from"),
    to: dayParam(raw, "to"),
    sort: ["received", "number", "remaining"].includes(sort) ? sort : "received",
    dir: dir === "asc" || dir === "desc" ? dir : "desc",
    page: pageOf(raw),
  };
}

function batchStateWhere(state: BatchStateFilter): Prisma.StockBatchWhereInput {
  switch (state) {
    case "in_stock":
      return { status: "ACTIVE", remainingQuantity: { gt: 0 } };
    case "depleted":
      return { status: "ACTIVE", remainingQuantity: 0 };
    case "pending":
      return { status: "PENDING_RECEIPT" };
    case "voided":
      return { status: "VOIDED" };
    default:
      return {};
  }
}

const BATCH_ROW_SELECT = {
  id: true,
  batchNumber: true,
  status: true,
  initialQuantity: true,
  remainingQuantity: true,
  unitCost: true,
  recommendedUnitPrice: true,
  recommendedRetailPrice: true,
  firstReceivedAt: true,
  createdAt: true,
  product: { select: { id: true, nameEn: true, nameSi: true, sku: true, unit: { select: { symbol: true } } } },
  supplier: { select: { id: true, name: true } },
  purchaseLine: { select: { purchase: { select: { id: true, purchaseNumber: true } } } },
  grnLines: {
    where: { grn: { status: "CONFIRMED" } },
    orderBy: { grn: { receivedAt: "asc" } },
    select: { quantityReceived: true, grn: { select: { id: true, grnNumber: true } } },
  },
} satisfies Prisma.StockBatchSelect;

type BatchRowData = Prisma.StockBatchGetPayload<{ select: typeof BATCH_ROW_SELECT }>;

export type BatchRow = {
  id: string;
  number: string;
  state: BatchState;
  product: { id: string; nameEn: string; nameSi: string | null; sku: string | null; unit: string };
  supplier: { id: string; name: string };
  purchase: { id: string; number: string };
  grns: { id: string; number: string }[];
  receivedAt: string | null;
  createdAt: string;
  received: string;
  initial: string;
  remaining: string;
  unitCost: string;
  recommendedPrice: string;
  /** Shop retail price future deliveries start with; null on batches that predate it. */
  retailPrice: string | null;
  value: string;
};

function toBatchRow(b: BatchRowData): BatchRow {
  const received = b.grnLines.reduce((total, l) => total.plus(l.quantityReceived), ZERO);
  return {
    id: b.id,
    number: b.batchNumber,
    state: batchStateOf(b.status, b.remainingQuantity.toString()),
    product: { id: b.product.id, nameEn: b.product.nameEn, nameSi: b.product.nameSi, sku: b.product.sku, unit: b.product.unit.symbol },
    supplier: b.supplier,
    purchase: { id: b.purchaseLine.purchase.id, number: b.purchaseLine.purchase.purchaseNumber },
    grns: b.grnLines.map((l) => ({ id: l.grn.id, number: l.grn.grnNumber ?? "GRN" })),
    receivedAt: b.firstReceivedAt?.toISOString() ?? null,
    createdAt: b.createdAt.toISOString(),
    received: received.toString(),
    initial: b.initialQuantity.toString(),
    remaining: b.remainingQuantity.toString(),
    unitCost: b.unitCost.toString(),
    recommendedPrice: b.recommendedUnitPrice.toString(),
    retailPrice: b.recommendedRetailPrice ? b.recommendedRetailPrice.toFixed(2) : null,
    value: b.remainingQuantity.times(b.unitCost).toDecimalPlaces(2).toFixed(2),
  };
}

async function batchWhere(params: Omit<BatchListParams, "sort" | "dir" | "page">): Promise<Prisma.StockBatchWhereInput> {
  const { timezone } = await getBusinessContext();
  const and: Prisma.StockBatchWhereInput[] = [batchStateWhere(params.state)];
  if (params.q) {
    const contains = { contains: params.q, mode: "insensitive" as const };
    and.push({
      OR: [
        { batchNumber: contains },
        { product: { nameEn: contains } },
        { product: { nameSi: contains } },
        { product: { sku: contains } },
        { purchaseLine: { purchase: { purchaseNumber: contains } } },
        { grnLines: { some: { grn: { grnNumber: contains } } } },
      ],
    });
  }
  if (params.supplier) and.push({ supplierId: params.supplier });
  if (params.product) and.push({ productId: params.product });
  if (params.from) and.push({ firstReceivedAt: { gte: zonedDayRange(params.from, timezone).start } });
  if (params.to) and.push({ firstReceivedAt: { lt: zonedDayRange(params.to, timezone).end } });
  return { AND: and };
}

export async function listBatches(params: BatchListParams) {
  await verifySession();
  const where = await batchWhere(params);
  const total = await prisma.stockBatch.count({ where });
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(params.page, pageCount);
  const orderBy: Prisma.StockBatchOrderByWithRelationInput[] =
    params.sort === "number"
      ? [{ batchNumber: params.dir }]
      : params.sort === "remaining"
        ? [{ remainingQuantity: params.dir }, { batchNumber: "asc" }]
        : [{ firstReceivedAt: { sort: params.dir, nulls: "last" } }, { createdAt: params.dir }];
  const batches = await prisma.stockBatch.findMany({ where, orderBy, skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE, select: BATCH_ROW_SELECT });
  return { rows: batches.map(toBatchRow), total, pageCount, page };
}

export async function getBatch(id: string) {
  await verifySession();
  const batch = await prisma.stockBatch.findUnique({
    where: { id },
    select: {
      ...BATCH_ROW_SELECT,
      updatedAt: true,
      product: { select: { id: true, nameEn: true, nameSi: true, sku: true, unit: { select: { symbol: true, name: true } }, category: { select: { name: true } } } },
      purchaseLine: { select: { quantity: true, receivedQuantity: true, closedQuantity: true, purchase: { select: { id: true, purchaseNumber: true, purchaseDate: true, status: true } } } },
      grnLines: {
        orderBy: { grn: { receivedAt: "asc" } },
        select: {
          id: true,
          quantityReceived: true,
          quantityAccepted: true,
          quantityDamaged: true,
          quantityRejected: true,
          discrepancyNote: true,
          grn: { select: { id: true, grnNumber: true, status: true, receivedAt: true, receivedBy: { select: { name: true } } } },
        },
      },
    },
  });
  if (!batch) return null;
  const movements = await listMovementRows({ batchId: id }, { take: 500, order: "asc" });
  const row = toBatchRow({ ...batch, grnLines: batch.grnLines.filter((l) => l.grn.status === "CONFIRMED") });
  return {
    ...row,
    product: { ...row.product, unitName: batch.product.unit.name, category: batch.product.category?.name ?? null },
    purchase: { ...row.purchase, date: fromDbDate(batch.purchaseLine.purchase.purchaseDate), status: batch.purchaseLine.purchase.status },
    ordered: batch.purchaseLine.quantity.toString(),
    updatedAt: batch.updatedAt.toISOString(),
    receipts: batch.grnLines.map((l) => ({
      id: l.id,
      grnId: l.grn.id,
      grnNumber: l.grn.grnNumber ?? "GRN",
      grnStatus: l.grn.status,
      receivedAt: l.grn.receivedAt.toISOString(),
      receivedBy: l.grn.receivedBy.name,
      received: l.quantityReceived.toString(),
      accepted: l.quantityAccepted.toString(),
      damaged: l.quantityDamaged.toString(),
      rejected: l.quantityRejected.toString(),
      note: l.discrepancyNote,
    })),
    movements: movements.rows,
    ledgerTotal: movements.rows.reduce((total, m) => total.plus(m.change), ZERO).toString(),
  };
}
export type BatchDetail = NonNullable<Awaited<ReturnType<typeof getBatch>>>;

// ========================================================= batch selection ===

export type SelectableBatch = {
  id: string;
  number: string;
  available: string;
  unitCost: string;
  recommendedPrice: string;
  /** Shop retail price saved with the batch (purchase or later edit); null on older batches. */
  retailPrice: string | null;
  /** Business day the batch first received stock (YYYY-MM-DD, business time zone). */
  receivedDay: string | null;
  supplierName: string;
  purchaseNumber: string;
};

/**
 * Batches the owner can choose from for one product (FR-STK-03). Manual
 * selection: nothing is picked automatically, the list is only ordered
 * oldest-received first.
 *   mode "available" -> ACTIVE batches with remaining > 0 (deliveries, decreases)
 *   mode "received"  -> every ACTIVE batch, including depleted ones (increases)
 * The server re-checks the chosen batch inside the posting transaction.
 */
export async function listSelectableBatches(productId: string, mode: "available" | "received" = "available"): Promise<SelectableBatch[]> {
  await verifySession();
  if (!UUID_RE.test(productId)) return [];
  const { timezone } = await getBusinessContext();
  const batches = await prisma.stockBatch.findMany({
    where: { productId, status: "ACTIVE", ...(mode === "available" ? { remainingQuantity: { gt: 0 } } : {}) },
    orderBy: [{ firstReceivedAt: "asc" }, { batchNumber: "asc" }],
    select: {
      id: true,
      batchNumber: true,
      remainingQuantity: true,
      unitCost: true,
      recommendedUnitPrice: true,
      recommendedRetailPrice: true,
      firstReceivedAt: true,
      supplier: { select: { name: true } },
      purchaseLine: { select: { purchase: { select: { purchaseNumber: true } } } },
    },
  });
  return batches.map((b) => ({
    id: b.id,
    number: b.batchNumber,
    available: b.remainingQuantity.toString(),
    unitCost: b.unitCost.toString(),
    recommendedPrice: b.recommendedUnitPrice.toString(),
    retailPrice: b.recommendedRetailPrice ? b.recommendedRetailPrice.toFixed(2) : null,
    receivedDay: b.firstReceivedAt ? calendarDateIn(timezone, b.firstReceivedAt) : null,
    supplierName: b.supplier.name,
    purchaseNumber: b.purchaseLine.purchase.purchaseNumber,
  }));
}

/** Products that have received stock (for choosing what to adjust). */
export async function listAdjustableProducts(q: string) {
  await verifySession();
  const result = await queryProductStock({ q, category: "", stock: "", status: "all", sort: "name", dir: "asc", page: 1 }, 30);
  const received = await prisma.stockBatch.groupBy({ by: ["productId"], where: { status: "ACTIVE", productId: { in: result.rows.map((r) => r.id) } } });
  const withStock = new Set(received.map((r) => r.productId));
  return result.rows.filter((r) => withStock.has(r.id));
}

// ============================================================== movements ===

export type MovementFilter = "" | Exclude<StockMovementType, "ADJUSTMENT"> | "ADJUSTMENT_IN" | "ADJUSTMENT_OUT";
const MOVEMENT_FILTERS: MovementFilter[] = ["GRN_RECEIPT", "GRN_REVERSAL", "DELIVERY_OUT", "DELIVERY_REVERSAL", "ADJUSTMENT_IN", "ADJUSTMENT_OUT"];

export type MovementListParams = { q: string; type: MovementFilter; product: string; batch: string; from: string; to: string; page: number };

export function parseMovementListParams(raw: RawSearchParams): MovementListParams {
  const type = first(raw, "type") as MovementFilter;
  return {
    q: search(raw),
    type: MOVEMENT_FILTERS.includes(type) ? type : "",
    product: idParam(raw, "product"),
    batch: idParam(raw, "batch"),
    from: dayParam(raw, "from"),
    to: dayParam(raw, "to"),
    page: pageOf(raw),
  };
}

export type MovementRow = {
  id: string;
  day: string;
  at: string;
  kind: ReturnType<typeof movementKindOf>;
  change: string;
  before: string;
  after: string;
  product: { id: string; nameEn: string; nameSi: string | null; sku: string | null; unit: string };
  batch: { id: string; number: string };
  reference: { label: string; href: string } | null;
  reason: string | null;
  by: string;
};

function movementWhere(params: Partial<Omit<MovementListParams, "page">> & { batchId?: string }): Prisma.StockMovementWhereInput {
  const and: Prisma.StockMovementWhereInput[] = [];
  if (params.q) {
    const contains = { contains: params.q, mode: "insensitive" as const };
    and.push({
      OR: [
        { batch: { batchNumber: contains } },
        { product: { nameEn: contains } },
        { product: { nameSi: contains } },
        { product: { sku: contains } },
        { grnLine: { grn: { grnNumber: contains } } },
        { stockAdjustment: { adjustmentNumber: contains } },
        { deliveryLine: { delivery: { invoiceNumber: contains } } },
        { reason: contains },
      ],
    });
  }
  if (params.type === "ADJUSTMENT_IN") and.push({ movementType: "ADJUSTMENT", quantityChange: { gt: 0 } });
  else if (params.type === "ADJUSTMENT_OUT") and.push({ movementType: "ADJUSTMENT", quantityChange: { lt: 0 } });
  else if (params.type) and.push({ movementType: params.type });
  if (params.product) and.push({ productId: params.product });
  if (params.batch) and.push({ batchId: params.batch });
  if (params.batchId) and.push({ batchId: params.batchId });
  if (params.from) and.push({ movementDate: { gte: toDbDate(params.from) } });
  if (params.to) and.push({ movementDate: { lte: toDbDate(params.to) } });
  return { AND: and };
}

async function listMovementRows(
  filters: Partial<Omit<MovementListParams, "page">> & { batchId?: string },
  opts: { skip?: number; take: number; order?: "asc" | "desc" },
): Promise<{ rows: MovementRow[]; where: Prisma.StockMovementWhereInput }> {
  const where = movementWhere(filters);
  const order = opts.order ?? "desc";
  const movements = await prisma.stockMovement.findMany({
    where,
    orderBy: [{ createdAt: order }, { id: order }],
    skip: opts.skip,
    take: opts.take,
    select: {
      id: true,
      movementType: true,
      quantityChange: true,
      balanceAfter: true,
      movementDate: true,
      createdAt: true,
      reason: true,
      createdBy: { select: { name: true } },
      product: { select: { id: true, nameEn: true, nameSi: true, sku: true, unit: { select: { symbol: true } } } },
      batch: { select: { id: true, batchNumber: true } },
      grnLine: { select: { grn: { select: { id: true, grnNumber: true } } } },
      stockAdjustment: { select: { id: true, adjustmentNumber: true } },
      deliveryLine: { select: { delivery: { select: { id: true, invoiceNumber: true } } } },
    },
  });
  return {
    where,
    rows: movements.map((m) => ({
      id: m.id,
      day: fromDbDate(m.movementDate),
      at: m.createdAt.toISOString(),
      kind: movementKindOf(m.movementType, m.quantityChange.toString()),
      change: m.quantityChange.toString(),
      before: m.balanceAfter.minus(m.quantityChange).toString(),
      after: m.balanceAfter.toString(),
      product: { id: m.product.id, nameEn: m.product.nameEn, nameSi: m.product.nameSi, sku: m.product.sku, unit: m.product.unit.symbol },
      batch: { id: m.batch.id, number: m.batch.batchNumber },
      reference: m.grnLine
        ? { label: m.grnLine.grn.grnNumber ?? "GRN", href: `/grn/${m.grnLine.grn.id}` }
        : m.stockAdjustment
          ? { label: m.stockAdjustment.adjustmentNumber, href: `/inventory/adjustments/${m.stockAdjustment.id}` }
          : m.deliveryLine
            ? { label: m.deliveryLine.delivery.invoiceNumber, href: `/deliveries/${m.deliveryLine.delivery.id}` }
            : null,
      reason: m.reason,
      by: m.createdBy.name,
    })),
  };
}

export async function listMovements(params: MovementListParams) {
  await verifySession();
  const where = movementWhere(params);
  const total = await prisma.stockMovement.count({ where });
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(params.page, pageCount);
  const { rows } = await listMovementRows(params, { skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE });
  return { rows, total, pageCount, page };
}

export async function getRecentMovements(filters: { product?: string } = {}, take = 8) {
  await verifySession();
  return (await listMovementRows(filters, { take })).rows;
}

/** Names for filter chips (product / batch given by id in the URL). */
export async function getFilterNames(ids: { product?: string; batch?: string }) {
  await verifySession();
  const [product, batch] = await Promise.all([
    ids.product ? prisma.product.findUnique({ where: { id: ids.product }, select: { nameEn: true } }) : null,
    ids.batch ? prisma.stockBatch.findUnique({ where: { id: ids.batch }, select: { batchNumber: true } }) : null,
  ]);
  return { product: product?.nameEn ?? null, batch: batch?.batchNumber ?? null };
}

// ============================================================ adjustments ===

export type AdjustmentListParams = { q: string; reason: StockAdjustmentReason | ""; direction: "" | "increase" | "decrease"; from: string; to: string; page: number };
const REASONS: StockAdjustmentReason[] = ["DAMAGED", "EXPIRED", "LOST_OR_STOLEN", "COUNT_CORRECTION", "RETURNED_TO_SUPPLIER", "REVERSAL", "OTHER"];

export function parseAdjustmentListParams(raw: RawSearchParams): AdjustmentListParams {
  const reason = first(raw, "reason") as StockAdjustmentReason;
  const direction = first(raw, "direction");
  return {
    q: search(raw),
    reason: REASONS.includes(reason) ? reason : "",
    direction: direction === "increase" || direction === "decrease" ? direction : "",
    from: dayParam(raw, "from"),
    to: dayParam(raw, "to"),
    page: pageOf(raw),
  };
}

const ADJUSTMENT_SELECT = {
  id: true,
  adjustmentNumber: true,
  adjustmentDate: true,
  quantityChange: true,
  reason: true,
  reasonNote: true,
  createdAt: true,
  createdBy: { select: { name: true } },
  reversalOf: { select: { id: true, adjustmentNumber: true } },
  reversedBy: { select: { id: true, adjustmentNumber: true } },
  batch: {
    select: {
      id: true,
      batchNumber: true,
      remainingQuantity: true,
      unitCost: true,
      product: { select: { id: true, nameEn: true, nameSi: true, sku: true, unit: { select: { symbol: true } } } },
    },
  },
} satisfies Prisma.StockAdjustmentSelect;

function toAdjustmentRow(a: Prisma.StockAdjustmentGetPayload<{ select: typeof ADJUSTMENT_SELECT }>) {
  return {
    id: a.id,
    number: a.adjustmentNumber,
    day: fromDbDate(a.adjustmentDate),
    createdAt: a.createdAt.toISOString(),
    change: a.quantityChange.toString(),
    value: a.quantityChange.abs().times(a.batch.unitCost).toDecimalPlaces(2).toFixed(2),
    reason: a.reason,
    note: a.reasonNote,
    by: a.createdBy.name,
    reversalOf: a.reversalOf ? { id: a.reversalOf.id, number: a.reversalOf.adjustmentNumber } : null,
    reversedBy: a.reversedBy ? { id: a.reversedBy.id, number: a.reversedBy.adjustmentNumber } : null,
    batch: { id: a.batch.id, number: a.batch.batchNumber, remaining: a.batch.remainingQuantity.toString(), unitCost: a.batch.unitCost.toString() },
    product: { id: a.batch.product.id, nameEn: a.batch.product.nameEn, nameSi: a.batch.product.nameSi, sku: a.batch.product.sku, unit: a.batch.product.unit.symbol },
  };
}
export type AdjustmentRow = ReturnType<typeof toAdjustmentRow>;

export async function listAdjustments(params: AdjustmentListParams) {
  await verifySession();
  const and: Prisma.StockAdjustmentWhereInput[] = [];
  if (params.q) {
    const contains = { contains: params.q, mode: "insensitive" as const };
    and.push({
      OR: [
        { adjustmentNumber: contains },
        { reasonNote: contains },
        { batch: { batchNumber: contains } },
        { batch: { product: { nameEn: contains } } },
        { batch: { product: { nameSi: contains } } },
        { batch: { product: { sku: contains } } },
      ],
    });
  }
  if (params.reason) and.push({ reason: params.reason });
  if (params.direction) and.push({ quantityChange: params.direction === "increase" ? { gt: 0 } : { lt: 0 } });
  if (params.from) and.push({ adjustmentDate: { gte: toDbDate(params.from) } });
  if (params.to) and.push({ adjustmentDate: { lte: toDbDate(params.to) } });
  const where: Prisma.StockAdjustmentWhereInput = { AND: and };
  const total = await prisma.stockAdjustment.count({ where });
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(params.page, pageCount);
  const rows = await prisma.stockAdjustment.findMany({
    where,
    orderBy: [{ adjustmentDate: "desc" }, { createdAt: "desc" }],
    skip: (page - 1) * PAGE_SIZE,
    take: PAGE_SIZE,
    select: ADJUSTMENT_SELECT,
  });
  return { rows: rows.map(toAdjustmentRow), total, pageCount, page };
}

export async function getAdjustment(id: string) {
  await verifySession();
  const adjustment = await prisma.stockAdjustment.findUnique({
    where: { id },
    select: { ...ADJUSTMENT_SELECT, stockMovements: { select: { balanceAfter: true, quantityChange: true } } },
  });
  if (!adjustment) return null;
  const movement = adjustment.stockMovements[0];
  return {
    ...toAdjustmentRow(adjustment),
    before: movement ? movement.balanceAfter.minus(movement.quantityChange).toString() : null,
    after: movement ? movement.balanceAfter.toString() : null,
  };
}

/** What the adjustment form needs about the product and its batches. */
export async function getAdjustmentContext(productId: string) {
  await verifySession();
  const product = await prisma.product.findUnique({
    where: { id: productId },
    select: { id: true, nameEn: true, nameSi: true, sku: true, isActive: true, unit: { select: { symbol: true, allowsDecimal: true } } },
  });
  if (!product) return null;
  const { timezone } = await getBusinessContext();
  const batches = await listSelectableBatches(productId, "received");
  return {
    product: { id: product.id, nameEn: product.nameEn, nameSi: product.nameSi, sku: product.sku, isActive: product.isActive, unit: product.unit.symbol, allowsDecimal: product.unit.allowsDecimal },
    batches,
    today: calendarDateIn(timezone),
  };
}

// ================================================================ reports ===

export type ReportKind = "current" | "batches" | "movements" | "low" | "out" | "valuation";
export const REPORT_KINDS: ReportKind[] = ["current", "batches", "movements", "low", "out", "valuation"];
export type ReportParams = { report: ReportKind; category: string; supplier: string; type: MovementFilter; from: string; to: string };

export function parseReportParams(raw: RawSearchParams, today: string): ReportParams {
  const report = first(raw, "report") as ReportKind;
  const type = first(raw, "type") as MovementFilter;
  return {
    report: REPORT_KINDS.includes(report) ? report : "current",
    category: idParam(raw, "category"),
    supplier: idParam(raw, "supplier"),
    type: MOVEMENT_FILTERS.includes(type) ? type : "",
    from: dayParam(raw, "from") || `${today.slice(0, 7)}-01`,
    to: dayParam(raw, "to") || today,
  };
}

const ROW_CAP = 2000;

/** Current stock / low-stock / out-of-stock reports: every matching active product. */
export async function getProductStockReport(params: ReportParams) {
  await verifySession();
  const stock: StockFilter = params.report === "low" ? "low" : params.report === "out" ? "out" : "";
  const { rows } = await queryProductStock({ q: "", category: params.category, stock, status: "active", sort: "name", dir: "asc", page: 1 }, null);
  const value = rows.reduce((total, r) => total.plus(r.value), ZERO);
  return { rows, totalValue: value.toFixed(2) };
}

/** Batch-wise stock: batches holding stock, with cost and value. */
export async function getBatchStockReport(params: ReportParams) {
  await verifySession();
  const where: Prisma.StockBatchWhereInput = {
    status: "ACTIVE",
    remainingQuantity: { gt: 0 },
    ...(params.supplier ? { supplierId: params.supplier } : {}),
    ...(params.category ? { product: { categoryId: params.category } } : {}),
  };
  const batches = await prisma.stockBatch.findMany({
    where,
    orderBy: [{ product: { nameEn: "asc" } }, { firstReceivedAt: "asc" }],
    take: ROW_CAP + 1,
    select: BATCH_ROW_SELECT,
  });
  const rows = batches.slice(0, ROW_CAP).map(toBatchRow);
  return { rows, truncated: batches.length > ROW_CAP, totalValue: rows.reduce((total, r) => total.plus(r.value), ZERO).toFixed(2) };
}

/** Stock movements in a period, with totals in and out per movement type. */
export async function getMovementReport(params: ReportParams) {
  await verifySession();
  const filters = { type: params.type, from: params.from, to: params.to };
  const { rows, where } = await listMovementRows(filters, { take: ROW_CAP + 1, order: "asc" });
  const totals = await prisma.stockMovement.groupBy({ by: ["movementType"], where, _sum: { quantityChange: true }, _count: true });
  const adjustmentSplit = await prisma.stockMovement.groupBy({
    by: ["movementType"],
    where: { AND: [where, { movementType: "ADJUSTMENT", quantityChange: { gt: 0 } }] },
    _sum: { quantityChange: true },
    _count: true,
  });
  const byKind = new Map<string, { count: number; quantity: string }>();
  for (const t of totals) {
    if (t.movementType !== "ADJUSTMENT") byKind.set(t.movementType, { count: t._count, quantity: (t._sum.quantityChange ?? ZERO).toString() });
  }
  const adjustAll = totals.find((t) => t.movementType === "ADJUSTMENT");
  if (adjustAll) {
    const inc = adjustmentSplit[0];
    const incQty = inc?._sum.quantityChange ?? ZERO;
    if (inc) byKind.set("ADJUSTMENT_IN", { count: inc._count, quantity: incQty.toString() });
    const outCount = adjustAll._count - (inc?._count ?? 0);
    if (outCount > 0) byKind.set("ADJUSTMENT_OUT", { count: outCount, quantity: (adjustAll._sum.quantityChange ?? ZERO).minus(incQty).toString() });
  }
  return { rows: rows.slice(0, ROW_CAP), truncated: rows.length > ROW_CAP, totals: byKind };
}

/** Stock valuation at buying cost (FR-STK-07), by product, category and supplier. */
export async function getValuationReport(params: ReportParams) {
  await verifySession();
  const rows = await prisma.$queryRaw<{ category: string | null; supplier: string; product_id: string; name_en: string; sku: string | null; unit: string; quantity: unknown; value: unknown; batches: number }[]>`
    SELECT c.name AS category, s.name AS supplier, p.id AS product_id, p.product_name_en AS name_en, p.sku, u.symbol AS unit,
           SUM(b.remaining_quantity) AS quantity, SUM(ROUND(b.remaining_quantity * b.unit_cost, 2)) AS value, COUNT(*)::int AS batches
    FROM ${sqlTable("stock_batches")} b
    JOIN ${sqlTable("products")} p ON p.id = b.product_id
    JOIN ${sqlTable("units")} u ON u.id = p.unit_id
    JOIN ${sqlTable("suppliers")} s ON s.id = b.supplier_id
    LEFT JOIN ${sqlTable("categories")} c ON c.id = p.category_id
    WHERE b.status = 'ACTIVE' AND b.remaining_quantity > 0
      ${params.category ? Prisma.sql`AND p.category_id = ${params.category}::uuid` : Prisma.empty}
      ${params.supplier ? Prisma.sql`AND b.supplier_id = ${params.supplier}::uuid` : Prisma.empty}
    GROUP BY c.name, s.name, p.id, u.symbol
    ORDER BY p.product_name_en, s.name`;

  type Group = { label: string; quantity: Prisma.Decimal; value: Prisma.Decimal; batches: number; unit: string | null; sku?: string | null; id?: string };
  const group = (key: (r: (typeof rows)[number]) => string, withUnit: boolean) => {
    const map = new Map<string, Group>();
    for (const r of rows) {
      const k = key(r);
      const g = map.get(k) ?? { label: k, quantity: ZERO, value: ZERO, batches: 0, unit: withUnit ? r.unit : null, sku: withUnit ? r.sku : undefined, id: withUnit ? r.product_id : undefined };
      g.quantity = g.quantity.plus(str(r.quantity));
      g.value = g.value.plus(str(r.value));
      g.batches += r.batches;
      map.set(k, g);
    }
    return [...map.values()].map((g) => ({ ...g, quantity: g.quantity.toString(), value: g.value.toFixed(2) }));
  };
  const byProduct = group((r) => `${r.name_en}\u0000${r.product_id}`, true).map((g) => ({ ...g, label: g.label.split("\u0000")[0] }));
  const byCategory = group((r) => r.category ?? "Uncategorised", false).sort((a, b) => Number(b.value) - Number(a.value));
  const bySupplier = group((r) => r.supplier, false).sort((a, b) => Number(b.value) - Number(a.value));
  const total = byProduct.reduce((t, g) => t.plus(g.value), ZERO).toFixed(2);
  return { byProduct, byCategory, bySupplier, total };
}


/** Movements for the Stage 10 reports (type, product, period), oldest first, capped. */
export async function listMovementsForReport(filters: { type: MovementFilter; product: string; from: string; to: string }, cap: number) {
  await verifySession();
  const { rows } = await listMovementRows(filters, { take: cap + 1, order: "asc" });
  return { rows: rows.slice(0, cap), truncated: rows.length > cap };
}
