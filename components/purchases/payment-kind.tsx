"use client";

import { cn } from "cn";
import { ALREADY_PAID, type PaymentKindValue } from "@/lib/purchases/validation";

export type PaymentKind = PaymentKindValue;

/** The owner's wording for "Already paid" (T122). */
export const ALREADY_PAID_TEXT = "This purchase was already paid to the supplier before being recorded in the ERP system. No new cash transaction will be recorded.";

const OPTIONS: { kind: PaymentKind; title: string; hint: string }[] = [
  { kind: "full", title: "Pay now", hint: "The full total is paid now: one supplier payment and one Money Out entry." },
  { kind: "partial", title: "Partially paid", hint: "Part of the total is paid now: Money Out increases by that part; the rest stays owed to the supplier." },
  { kind: "credit", title: "Credit / Unpaid", hint: "Nothing is paid now. The full total is owed to the supplier; pay it later in Payments." },
  { kind: ALREADY_PAID, title: "Already paid (Paid before ERP)", hint: ALREADY_PAID_TEXT },
];

/** How a purchase is paid when the order is placed. The server re-checks every choice (validatePayment). */
export function PaymentKindChoice({ value, onChange, className }: { value: PaymentKind; onChange: (value: PaymentKind) => void; className?: string }) {
  return (
    <fieldset className={cn("grid gap-2 sm:grid-cols-2", className)} data-testid="payment-kind">
      <legend className="mb-1.5 text-sm font-medium">How is this purchase paid?</legend>
      {OPTIONS.map(({ kind, title, hint }) => (
        <label key={kind} className={cn("flex cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2", value === kind ? "border-foreground/40 bg-muted/40" : "")}>
          <input type="radio" name="paymentKind" value={kind} checked={value === kind} onChange={() => onChange(kind)} className="mt-1 size-4 accent-foreground" />
          <span className="flex flex-col">
            <span className="text-sm font-medium">{title}</span>
            <span className="text-xs text-muted-foreground">{hint}</span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}
