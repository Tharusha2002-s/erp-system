import { Ban, CheckCircle2, CircleAlert, CircleDashed, CirclePause, CircleX, ClipboardList, Clock, FilePen, PackageCheck, PackageMinus, PackageOpen, PackageX, Truck, type LucideIcon } from "lucide-react";
import { cn } from "cn";
import type { GrnStatus, PaymentStatus, PurchaseStatus, RecordStatus, ShopOrderStatus } from "@/lib/generated/prisma/enums";
import { BATCH_STATE_LABEL, type BatchState, STOCK_STATUS_LABEL, type StockStatus } from "@/lib/inventory/rules";

type Tone = "good" | "warning" | "critical" | "neutral";

const ICON_TONE: Record<Tone, string> = {
  good: "text-status-good",
  warning: "text-status-warning",
  critical: "text-status-critical",
  neutral: "text-muted-foreground",
};

/**
 * Status chip: the status colour is carried by the icon, and the label stays
 * in the normal text colour, so state is never communicated by colour alone.
 */
export function StatusBadge({ icon: Icon, tone, label, className }: { icon: LucideIcon; tone: Tone; label: string; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-full border bg-background px-2 py-0.5 text-xs font-medium whitespace-nowrap text-foreground",
        className,
      )}
    >
      <Icon className={cn("size-3.5", ICON_TONE[tone])} aria-hidden />
      {label}
    </span>
  );
}

const PAYMENT: Record<PaymentStatus, { icon: LucideIcon; tone: Tone; label: string }> = {
  PAID: { icon: CheckCircle2, tone: "good", label: "Paid" },
  PARTIALLY_PAID: { icon: CircleDashed, tone: "warning", label: "Partially paid" },
  UNPAID: { icon: CircleAlert, tone: "critical", label: "Unpaid" },
};

export function PaymentStatusBadge({ status }: { status: PaymentStatus }) {
  return <StatusBadge {...PAYMENT[status]} />;
}

/** A purchase's payment: "Already paid (before ERP)" when settled as paid before the ERP (T122), else its status. */
export function PurchasePaymentBadge({ status, alreadyPaid }: { status: PaymentStatus; alreadyPaid: boolean }) {
  return alreadyPaid && status === "PAID" ? <StatusBadge icon={CheckCircle2} tone="good" label="Already paid (before ERP)" /> : <PaymentStatusBadge status={status} />;
}

export function RecordStatusBadge({ status }: { status: RecordStatus }) {
  return status === "VOIDED" ? (
    <StatusBadge icon={Ban} tone="neutral" label="Voided" />
  ) : (
    <StatusBadge icon={CheckCircle2} tone="good" label="Completed" />
  );
}

/** Delivery lifecycle: a posted delivery is "Delivered"; a cancelled one "Voided". */
export function DeliveryStatusBadge({ status }: { status: RecordStatus }) {
  return status === "VOIDED" ? <StatusBadge icon={Ban} tone="neutral" label="Voided" /> : <StatusBadge icon={Truck} tone="good" label="Delivered" />;
}

export function StockLevelBadge({ outOfStock }: { outOfStock: boolean }) {
  return outOfStock ? (
    <StatusBadge icon={PackageX} tone="critical" label="Out of stock" />
  ) : (
    <StatusBadge icon={CircleX} tone="warning" label="Low stock" />
  );
}

export function ActiveBadge({ active }: { active: boolean }) {
  return active ? (
    <StatusBadge icon={CheckCircle2} tone="good" label="Active" />
  ) : (
    <StatusBadge icon={CirclePause} tone="neutral" label="Inactive" />
  );
}

const PURCHASE: Record<PurchaseStatus, { icon: LucideIcon; tone: Tone; label: string }> = {
  DRAFT: { icon: FilePen, tone: "neutral", label: "Draft" },
  ORDERED: { icon: ClipboardList, tone: "warning", label: "Ordered" },
  PARTIALLY_RECEIVED: { icon: PackageOpen, tone: "warning", label: "Partially received" },
  RECEIVED: { icon: PackageCheck, tone: "good", label: "Received" },
  CANCELLED: { icon: Ban, tone: "neutral", label: "Cancelled" },
};

export function PurchaseStatusBadge({ status }: { status: PurchaseStatus }) {
  return <StatusBadge {...PURCHASE[status]} />;
}

const GRN: Record<GrnStatus, { icon: LucideIcon; tone: Tone; label: string }> = {
  DRAFT: { icon: FilePen, tone: "neutral", label: "Draft" },
  CONFIRMED: { icon: PackageCheck, tone: "good", label: "Confirmed" },
  VOIDED: { icon: Ban, tone: "neutral", label: "Voided" },
};

export function GrnStatusBadge({ status }: { status: GrnStatus }) {
  return <StatusBadge {...GRN[status]} />;
}

const STOCK: Record<StockStatus, { icon: LucideIcon; tone: Tone }> = {
  IN_STOCK: { icon: CheckCircle2, tone: "good" },
  LOW_STOCK: { icon: CircleX, tone: "warning" },
  OUT_OF_STOCK: { icon: PackageX, tone: "critical" },
};

export function StockStatusBadge({ status }: { status: StockStatus }) {
  return <StatusBadge {...STOCK[status]} label={STOCK_STATUS_LABEL[status]} />;
}

const BATCH: Record<BatchState, { icon: LucideIcon; tone: Tone }> = {
  PENDING: { icon: Clock, tone: "neutral" },
  IN_STOCK: { icon: PackageCheck, tone: "good" },
  DEPLETED: { icon: PackageMinus, tone: "neutral" },
  VOIDED: { icon: Ban, tone: "neutral" },
};

export function BatchStateBadge({ state }: { state: BatchState }) {
  return <StatusBadge {...BATCH[state]} label={BATCH_STATE_LABEL[state]} />;
}

const ORDER: Record<ShopOrderStatus, { icon: LucideIcon; tone: Tone; label: string }> = {
  PENDING: { icon: Clock, tone: "warning", label: "Pending delivery" },
  PARTIALLY_DELIVERED: { icon: PackageOpen, tone: "warning", label: "Partially delivered" },
  DELIVERED: { icon: PackageCheck, tone: "good", label: "Delivered" },
  CANCELLED: { icon: Ban, tone: "neutral", label: "Cancelled" },
};

/** A shop order's progress (T132): collected, partly or fully delivered, or cancelled. */
export function OrderStatusBadge({ status }: { status: ShopOrderStatus }) {
  return <StatusBadge {...ORDER[status]} />;
}
