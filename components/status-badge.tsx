import { Ban, CheckCircle2, CircleAlert, CircleDashed, CirclePause, CircleX, PackageX, type LucideIcon } from "lucide-react";
import { cn } from "cn";
import type { PaymentStatus, RecordStatus } from "@/lib/generated/prisma/enums";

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
function StatusBadge({ icon: Icon, tone, label, className }: { icon: LucideIcon; tone: Tone; label: string; className?: string }) {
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

export function RecordStatusBadge({ status }: { status: RecordStatus }) {
  return status === "VOIDED" ? (
    <StatusBadge icon={Ban} tone="neutral" label="Voided" />
  ) : (
    <StatusBadge icon={CheckCircle2} tone="good" label="Completed" />
  );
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
