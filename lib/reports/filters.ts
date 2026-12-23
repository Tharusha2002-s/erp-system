import type { PaymentMethod, PaymentStatus, PurchaseStatus, ShopAdjustmentType } from "@/lib/generated/prisma/enums";
import type { MovementFilter } from "@/lib/inventory/queries";
import { type FilterKey, type ReportDef, DEFAULT_REPORT, reportDef } from "./catalog";
import { type Period, resolvePeriod } from "./period";

/**
 * Validated report filters. Only the filters the chosen report declares are
 * read from the URL; everything else stays at its default, so a filter that
 * is shown always affects the data and one that isn't never does.
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Raw = Record<string, string | string[] | undefined>;
const first = (raw: Raw, key: string) => {
  const v = raw[key];
  return (Array.isArray(v) ? v[0] : v) ?? "";
};
const pick = <T extends string>(value: string, allowed: readonly T[], fallback: T): T => ((allowed as readonly string[]).includes(value) ? (value as T) : fallback);

export const INVOICE_STATUSES = ["posted", "voided", "all"] as const;
export const RECORD_STATUSES = ["posted", "voided", "all"] as const;
export const GRN_STATUSES = ["confirmed", "voided", "all"] as const;
export const ADJUSTMENT_STATES = ["all", "active", "reversed"] as const;
export const GRAINS = ["day", "week", "month"] as const;
const PAYMENT_STATUSES: PaymentStatus[] = ["UNPAID", "PARTIALLY_PAID", "PAID"];
const PURCHASE_STATUSES: PurchaseStatus[] = ["DRAFT", "ORDERED", "PARTIALLY_RECEIVED", "RECEIVED", "CANCELLED"];
const METHODS: PaymentMethod[] = ["CASH", "BANK_TRANSFER", "CARD", "CHEQUE", "OTHER"];
const ADJ_TYPES: ShopAdjustmentType[] = ["DISCOUNT", "BAD_DEBT_WRITE_OFF", "CORRECTION", "OTHER", "REVERSAL"];
const MOVEMENTS: MovementFilter[] = ["GRN_RECEIPT", "GRN_REVERSAL", "DELIVERY_OUT", "DELIVERY_REVERSAL", "ADJUSTMENT_IN", "ADJUSTMENT_OUT"];

export type ReportFilters = {
  def: ReportDef & { category: string };
  period: Period;
  shop: string;
  supplier: string;
  product: string;
  category: string;
  invoiceStatus: (typeof INVOICE_STATUSES)[number];
  paymentStatus: PaymentStatus | "";
  purchaseStatus: PurchaseStatus | "";
  grnStatus: (typeof GRN_STATUSES)[number];
  recordStatus: (typeof RECORD_STATUSES)[number];
  movementType: MovementFilter | "";
  method: PaymentMethod | "";
  adjustmentType: ShopAdjustmentType | "";
  direction: "INCREASE" | "REDUCTION" | "";
  adjustmentState: (typeof ADJUSTMENT_STATES)[number];
  grain: (typeof GRAINS)[number] | "";
  page: number;
};

export function parseReportFilters(raw: Raw, today: string): ReportFilters {
  const def = reportDef(first(raw, "report")) ?? reportDef(DEFAULT_REPORT)!;
  const has = (key: FilterKey) => def.filters.includes(key);
  const id = (key: string) => (UUID_RE.test(first(raw, key)) ? first(raw, key) : "");
  return {
    def: def as ReportDef & { category: string },
    period: resolvePeriod({ preset: first(raw, "period"), from: first(raw, "from"), to: first(raw, "to") }, today),
    shop: has("shop") ? id("shop") : "",
    supplier: has("supplier") ? id("supplier") : "",
    product: has("product") ? id("product") : "",
    category: has("category") ? id("category") : "",
    invoiceStatus: has("invoiceStatus") ? pick(first(raw, "status"), INVOICE_STATUSES, "posted") : "posted",
    paymentStatus: has("paymentStatus") ? pick<PaymentStatus | "">(first(raw, "payment"), PAYMENT_STATUSES, "") : "",
    purchaseStatus: has("purchaseStatus") ? pick<PurchaseStatus | "">(first(raw, "pstatus"), PURCHASE_STATUSES, "") : "",
    grnStatus: has("grnStatus") ? pick(first(raw, "status"), GRN_STATUSES, "confirmed") : "confirmed",
    recordStatus: has("recordStatus") ? pick(first(raw, "status"), RECORD_STATUSES, "all") : "all",
    movementType: has("movementType") ? pick<MovementFilter | "">(first(raw, "type"), MOVEMENTS, "") : "",
    method: has("method") ? pick<PaymentMethod | "">(first(raw, "method"), METHODS, "") : "",
    adjustmentType: has("adjustmentType") ? pick<ShopAdjustmentType | "">(first(raw, "type"), ADJ_TYPES, "") : "",
    direction: has("direction") ? pick<"INCREASE" | "REDUCTION" | "">(first(raw, "direction"), ["INCREASE", "REDUCTION"], "") : "",
    adjustmentState: has("adjustmentState") ? pick(first(raw, "state"), ADJUSTMENT_STATES, "all") : "all",
    grain: has("grain") ? pick<(typeof GRAINS)[number] | "">(first(raw, "grain"), GRAINS, "") : "",
    page: Math.min(Math.max(Number.parseInt(first(raw, "page"), 10) || 1, 1), 10_000),
  };
}
