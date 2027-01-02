import { compare, parseFixed, subtract } from "@/lib/fixed-decimal";
import type { BatchStatus, StockAdjustmentReason, StockMovementType } from "@/lib/generated/prisma/enums";

/**
 * Inventory rules (pure functions, shared by server, UI and unit tests).
 *
 * Source of truth: stock_batches.remaining_quantity, changed only together
 * with an append-only stock_movements row (SUM of a batch's movements always
 * equals its remaining quantity). Available product stock = SUM(remaining) of
 * ACTIVE batches (FR-PROD-16); value = SUM(remaining x batch unit cost)
 * (FR-STK-07).
 */

const qty = (value: string) => parseFixed(value.replace(/^-/, ""), 3, 12) ?? { units: 0n, scale: 3 };

// ---------------------------------------------------------- stock status ---

export type StockStatus = "IN_STOCK" | "LOW_STOCK" | "OUT_OF_STOCK";

export const STOCK_STATUS_LABEL: Record<StockStatus, string> = {
  IN_STOCK: "In stock",
  LOW_STOCK: "Low stock",
  OUT_OF_STOCK: "Out of stock",
};

/**
 * Out of stock: nothing available. Low stock: at or below the product's
 * reorder level (SRS 8.1 "at or below configured threshold"), which is
 * products.minimum_stock; a level of 0 never makes a product "low".
 */
export function stockStatusOf(available: string, reorderLevel: string): StockStatus {
  const a = qty(available);
  if (a.units <= 0n) return "OUT_OF_STOCK";
  return compare(a, qty(reorderLevel)) <= 0 ? "LOW_STOCK" : "IN_STOCK";
}

// ----------------------------------------------------------- batch state ---

export type BatchState = "PENDING" | "IN_STOCK" | "DEPLETED" | "VOIDED";

export const BATCH_STATE_LABEL: Record<BatchState, string> = {
  PENDING: "Awaiting receipt",
  IN_STOCK: "In stock",
  DEPLETED: "Depleted",
  VOIDED: "Voided",
};

/** Display state: an ACTIVE batch with nothing left is "Depleted" (kept for history). */
export function batchStateOf(status: BatchStatus, remaining: string): BatchState {
  if (status === "PENDING_RECEIPT") return "PENDING";
  if (status === "VOIDED") return "VOIDED";
  return qty(remaining).units > 0n ? "IN_STOCK" : "DEPLETED";
}

// -------------------------------------------------------------- movements ---

export type MovementKind = StockMovementType | "ADJUSTMENT_IN" | "ADJUSTMENT_OUT";

export const MOVEMENT_LABEL: Record<Exclude<MovementKind, "ADJUSTMENT">, string> = {
  GRN_RECEIPT: "GRN receipt",
  GRN_REVERSAL: "GRN void (reversal)",
  DELIVERY_OUT: "Shop delivery",
  DELIVERY_REVERSAL: "Delivery void (return to batch)",
  ADJUSTMENT_IN: "Adjustment increase",
  ADJUSTMENT_OUT: "Adjustment decrease",
};

/** Adjustments are one movement type with a signed quantity; show their direction. */
export function movementKindOf(type: StockMovementType, quantityChange: string): Exclude<MovementKind, "ADJUSTMENT"> {
  if (type !== "ADJUSTMENT") return type;
  return quantityChange.trim().startsWith("-") ? "ADJUSTMENT_OUT" : "ADJUSTMENT_IN";
}

// ------------------------------------------------------------ adjustments ---

export type AdjustmentDirection = "increase" | "decrease";

export const ADJUSTMENT_REASON_LABEL: Record<StockAdjustmentReason, string> = {
  DAMAGED: "Damaged",
  EXPIRED: "Expired",
  LOST_OR_STOLEN: "Lost or stolen",
  COUNT_CORRECTION: "Stock count correction",
  RETURNED_TO_SUPPLIER: "Returned to supplier",
  REVERSAL: "Reversal of an earlier adjustment",
  OTHER: "Other",
};

/**
 * Reasons the owner may pick. Loss reasons only reduce stock (also a DB CHECK);
 * REVERSAL is created only by "Reverse adjustment".
 */
export const ADJUSTMENT_REASONS: Record<AdjustmentDirection, StockAdjustmentReason[]> = {
  decrease: ["DAMAGED", "EXPIRED", "LOST_OR_STOLEN", "RETURNED_TO_SUPPLIER", "COUNT_CORRECTION", "OTHER"],
  increase: ["COUNT_CORRECTION", "OTHER"],
};

/** Why an adjustment can't be reversed (null = it can). */
export function adjustmentReversalBlock(a: { reason: StockAdjustmentReason; reversed: boolean; quantityChange: string; batchRemaining: string; reserved?: string }): string | null {
  if (a.reason === "REVERSAL") return "This adjustment is itself a reversal.";
  if (a.reversed) return "This adjustment has already been reversed.";
  // Reversing an increase takes that quantity back out of the batch (never stock reserved by orders, T135).
  if (!a.quantityChange.trim().startsWith("-")) {
    if (compare(qty(a.batchRemaining), qty(a.quantityChange)) < 0) return "The stock this adjustment added has already been used, so it can't be reversed.";
    if (compare(subtract(qty(a.batchRemaining), qty(a.reserved ?? "0")), qty(a.quantityChange)) < 0) {
      return "Part of this batch is reserved for orders waiting for delivery, so this adjustment can't be reversed now. Change or cancel those orders first.";
    }
  }
  return null;
}

// ------------------------------------------------------------------ GRN ---

/**
 * Whether voiding a GRN line can take its accepted quantity back out of the
 * batch cleanly:
 *  - the accepted stock must still be there (nothing delivered/adjusted out
 *    of it), and
 *  - if this GRN is the batch's only receipt, nothing may have been added by
 *    an adjustment either (the batch would return to "awaiting receipt" while
 *    still holding stock).
 */
export function grnLineVoidable(b: { accepted: string; remaining: string; initial: string }): boolean {
  const accepted = qty(b.accepted);
  if (accepted.units <= 0n) return true;
  const remaining = qty(b.remaining);
  if (compare(remaining, accepted) < 0) return false;
  const initialAfter = subtract(qty(b.initial), accepted);
  const remainingAfter = subtract(remaining, accepted);
  return !(initialAfter.units <= 0n && remainingAfter.units > 0n);
}
