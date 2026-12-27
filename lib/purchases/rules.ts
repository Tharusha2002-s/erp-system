import { parseSignedFixed } from "@/lib/fixed-decimal";
import type { PurchaseStatus } from "@/lib/generated/prisma/enums";

/**
 * Purchase workflow rules (pure functions, shared by server actions and UI).
 *
 *   DRAFT --place order--> ORDERED --GRN--> PARTIALLY_RECEIVED --GRN--> RECEIVED
 *     |                       |
 *     +------cancel-----------+--> CANCELLED
 *
 * Receipt states are never set by hand: they are derived from the quantities
 * received through confirmed GRNs (Stage 6) with deriveReceiptStatus().
 */

export const PURCHASE_STATUS_LABEL: Record<PurchaseStatus, string> = {
  DRAFT: "Draft",
  ORDERED: "Ordered",
  PARTIALLY_RECEIVED: "Partially received",
  RECEIVED: "Received",
  CANCELLED: "Cancelled",
};

/** Purchases that count as real commitments (supplier payable, reports, dashboard). */
export const COMMITTED_PURCHASE_STATUSES = ["ORDERED", "PARTIALLY_RECEIVED", "RECEIVED"] as const satisfies readonly PurchaseStatus[];

export type PurchaseFacts = {
  status: PurchaseStatus;
  /** Any quantity received or closed on any line (confirmed GRNs). */
  hasReceipts: boolean;
  /** Any GRN exists for this purchase, including voided ones (they keep history linked to the lines). */
  hasGrns: boolean;
  /** Any GRN that is not voided. */
  hasActiveGrns?: boolean;
};

export type Decision = { allowed: true } | { allowed: false; reason: string };

const yes: Decision = { allowed: true };
const no = (reason: string): Decision => ({ allowed: false, reason });

/** Lines, supplier, date and prices can change. */
export function canEditLines(p: PurchaseFacts): Decision {
  if (p.status === "DRAFT") return yes;
  if (p.status === "ORDERED") {
    if (p.hasReceipts || p.hasGrns) return no("Goods have been received against this purchase, so its lines can't change.");
    return yes;
  }
  if (p.status === "CANCELLED") return no("Cancelled purchases can't be edited.");
  return no("Goods have been received against this purchase, so its lines can't change.");
}

/** Notes and the supplier's invoice reference can always change unless cancelled. */
export function canEditDetails(p: PurchaseFacts): Decision {
  return p.status === "CANCELLED" ? no("Cancelled purchases can't be edited.") : yes;
}

export function canPlaceOrder(p: PurchaseFacts): Decision {
  return p.status === "DRAFT" ? yes : no("Only draft purchases can be placed as orders.");
}

/** Received stock must be handled through its GRNs first (Stage 6). */
export function canCancel(p: PurchaseFacts): Decision {
  if (p.status === "CANCELLED") return no("This purchase is already cancelled.");
  if (p.status === "DRAFT") return yes;
  // Voided GRNs no longer block cancelling (their stock was reversed).
  if (p.hasReceipts || (p.hasActiveGrns ?? p.hasGrns) || p.status !== "ORDERED") {
    return no("Goods have been received against this purchase. Void its GRNs first, then cancel.");
  }
  return yes;
}

const positive = (money: string) => (parseSignedFixed(money, 2)?.units ?? 0n) > 0n;

/**
 * "Mark as already paid" (T122): what is still owed on a placed or received
 * purchase was paid outside the ERP before it was recorded (e.g. existing
 * stock entered on credit). Settles that rest with no cash.
 */
export function canMarkAlreadyPaid(p: { status: PurchaseStatus; outstanding: string }): Decision {
  if (p.status === "DRAFT") return no("Place the order first; you can choose Already paid there.");
  if (p.status === "CANCELLED") return no("This purchase is cancelled.");
  if (!positive(p.outstanding)) return no("Nothing is owed on this purchase.");
  return yes;
}

/** Undo "Already paid": the purchase owes its supplier again what the settlement covered. */
export function canUndoAlreadyPaid(p: { status: PurchaseStatus; paidBefore: string }): Decision {
  if (p.status === "DRAFT" || p.status === "CANCELLED") return no("Only a placed or received purchase can change.");
  if (!positive(p.paidBefore)) return no("This purchase isn't marked as already paid.");
  return yes;
}

/** Goods can be received against ordered purchases with something still outstanding. */
export function canReceive(p: Pick<PurchaseFacts, "status">): Decision {
  if (p.status === "ORDERED" || p.status === "PARTIALLY_RECEIVED") return yes;
  if (p.status === "DRAFT") return no("Place the order before receiving goods.");
  if (p.status === "RECEIVED") return no("Everything on this purchase has been received.");
  return no("Cancelled purchases can't receive goods.");
}

/**
 * Receipt status from ordered vs received quantities (decimal strings).
 * Used by the GRN module whenever a GRN is confirmed or voided.
 */
export function deriveReceiptStatus(
  lines: { quantity: string; receivedQuantity: string; closedQuantity?: string }[],
): "ORDERED" | "PARTIALLY_RECEIVED" | "RECEIVED" {
  const toUnits = (value: string) => {
    const [int, frac = ""] = value.split(".");
    return BigInt(int + frac.padEnd(3, "0").slice(0, 3));
  };
  let anyProgress = false;
  let allComplete = lines.length > 0;
  for (const line of lines) {
    const ordered = toUnits(line.quantity);
    const received = toUnits(line.receivedQuantity);
    const closed = toUnits(line.closedQuantity ?? "0");
    // A line is complete when everything ordered has either arrived or been
    // closed as "will not be delivered".
    if (received + closed > ordered) throw new Error("Received quantity exceeds ordered quantity.");
    if (received > 0n || closed > 0n) anyProgress = true;
    if (received + closed < ordered) allComplete = false;
  }
  return allComplete ? "RECEIVED" : anyProgress ? "PARTIALLY_RECEIVED" : "ORDERED";
}
