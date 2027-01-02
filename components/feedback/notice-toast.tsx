"use client";

import { useEffect } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";

/**
 * Shows a success toast after a redirect from a Server Action
 * (`?notice=product-created`), then removes the parameter from the URL so a
 * refresh doesn't show it again. Only known notice keys are displayed.
 */
const NOTICES: Record<string, string> = {
  "product-created": "Product created.",
  "product-updated": "Product saved.",
  "product-deleted": "Product deleted.",
  "supplier-created": "Supplier created.",
  "supplier-updated": "Supplier saved.",
  "supplier-deleted": "Supplier deleted.",
  "shop-created": "Shop created.",
  "shop-updated": "Shop saved.",
  "shop-deleted": "Shop deleted.",
  "purchase-draft": "Purchase saved as a draft.",
  "purchase-ordered": "Order placed. Stock will be added when the goods are received (GRN).",
  "purchase-updated": "Purchase saved.",
  "grn-created": "GRN confirmed. Accepted quantities were added to stock.",
  "adjustment-created": "Stock adjusted. The change was recorded in the batch's movement history.",
  "payment-recorded": "Payment recorded. The invoices and the shop's balance are updated, with one money-in cashbook entry.",
  "adjustment-saved": "Balance adjustment saved. No cash was recorded.",
  "opening-balance-saved": "Opening balance saved. No cash, sale or purchase was recorded.",
  "supplier-payment-recorded": "Supplier payment recorded, with one money-out cashbook entry.",
  "expense-recorded": "Expense recorded, with one money-out cashbook entry.",
  "balance-entry-recorded": "Business balance entry recorded. No cash, sale or payment was recorded with it.",
  "balance-opening-set": "Opening business balance set. No cash, sale or payment was recorded with it.",
  "order-collected": "Order saved: pending delivery. Its stock is reserved in the chosen batches; nothing counts in sales, profit or the shop’s balance until the delivery is completed. Print the order confirmation for the shop.",
  "order-updated": "Order updated. Its stock reservations follow the new lines; the order as it was is kept in its history.",
  "order-delivered": "Delivery completed. The sale is recorded on the delivery date, the stock was taken from the reserved batches, and the order is in the shop’s balance with the payment received; the invoice is ready to print.",
  "order-already-delivered": "This order was already delivered. Here is its invoice.",
  "delivery-updated": "Invoice updated. Stock, totals and the shop's balance follow the new lines; the change is in the edit history.",
  "delivery-updated-paid-reduced":
    "Invoice updated below what was paid. The paid amount now matches the new total: the receipt was replaced by a smaller one and the difference is recorded as money handed back.",
  "grn-created-uncredited":
    "GRN confirmed. Part of the deduction for damaged/rejected or short goods exceeds what is still owed to the supplier; settle it with them (Payments stage).",
};

export function NoticeToast() {
  const params = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const notice = params.get("notice");

  useEffect(() => {
    if (!notice) return;
    const message = NOTICES[notice];
    if (message) toast.success(message, { id: notice });
    const rest = new URLSearchParams(params);
    rest.delete("notice");
    const query = rest.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  }, [notice, params, pathname, router]);

  return null;
}
