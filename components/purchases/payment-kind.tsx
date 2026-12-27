"use client";

import { cn } from "cn";
import { ALREADY_PAID } from "@/lib/purchases/validation";

export type PaymentKind = "now" | typeof ALREADY_PAID;

/**
 * How a purchase is paid when the order is placed (T122): paid now / partly /
 * on credit (the amount fields), or "Already paid" before recording in the ERP
 * (settled in full: nothing owed, no cash payment, no Money Out).
 */
export function PaymentKindChoice({ value, onChange, className }: { value: PaymentKind; onChange: (value: PaymentKind) => void; className?: string }) {
  const option = (kind: PaymentKind, title: string, hint: string) => (
    <label className={cn("flex cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2", value === kind ? "border-foreground/40 bg-muted/40" : "")}>
      <input type="radio" name="paymentKind" value={kind} checked={value === kind} onChange={() => onChange(kind)} className="mt-1 size-4 accent-foreground" />
      <span className="flex flex-col">
        <span className="text-sm font-medium">{title}</span>
        <span className="text-xs text-muted-foreground">{hint}</span>
      </span>
    </label>
  );
  return (
    <fieldset className={cn("flex flex-col gap-2", className)} data-testid="payment-kind">
      <legend className="mb-1.5 text-sm font-medium">How is this purchase paid?</legend>
      {option("now", "Pay now, partly or on credit", "Enter what is paid now; leave 0 to buy on credit. The rest becomes a supplier payable.")}
      {option(
        ALREADY_PAID,
        "Already paid (paid before recording in the ERP)",
        "For goods paid for earlier, outside the ERP. The purchase is fully paid and nothing is owed. No cash payment or Money Out is recorded.",
      )}
    </fieldset>
  );
}
