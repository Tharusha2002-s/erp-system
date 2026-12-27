import Link from "next/link";
import { Ban, Plus } from "lucide-react";
import { Money } from "@/components/finance/parts";
import { ReasonDialog } from "@/components/finance/reason-dialog";
import { PaymentStatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { voidSupplierOpeningBalance } from "@/lib/finance/opening-actions";
import type { ShopOpening, SupplierOpening } from "@/lib/finance/queries";
import { OPENING_BALANCE_TEXT } from "@/lib/finance/rules";
import { formatCalendarDate, formatDateTime } from "@/lib/format";

/**
 * Opening outstanding balance (T124) on the shop / supplier page: the amount
 * owed from before the ERP, what has been paid (or reduced) against it, and
 * what is still owed. Added later from here if the record has none.
 */
export function OpeningBalanceCard(
  props:
    | { party: "shop"; id: string; opening: ShopOpening | null; currency: string }
    | { party: "supplier"; id: string; opening: SupplierOpening | null; voided: SupplierOpening[]; currency: string },
) {
  const { party, id, opening, currency } = props;
  const addHref = `/${party === "shop" ? "shops" : "suppliers"}/${id}/opening-balance`;
  return (
    <Card data-testid="opening-balance">
      <CardHeader>
        <CardTitle>
          <h3>Opening balance</h3>
        </CardTitle>
        <CardDescription>{party === "shop" ? "What this shop owed you before the ERP." : "What you owed this supplier before the ERP."} {OPENING_BALANCE_TEXT}</CardDescription>
        {!opening && (
          <CardAction>
            <Button asChild variant="outline" className="h-8 px-3">
              <Link href={addHref}>
                <Plus aria-hidden />
                Add opening balance
              </Link>
            </Button>
          </CardAction>
        )}
      </CardHeader>
      <CardContent className="flex flex-col gap-3 text-sm">
        {opening ? (
          <>
            <dl className="grid gap-3 sm:grid-cols-4">
              <div>
                <dt className="text-xs text-muted-foreground">Opening balance</dt>
                <dd className="font-medium">
                  <Money value={opening.amount} currency={currency} testId="opening-amount" />
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Paid against it</dt>
                <dd className="font-medium">
                  <Money value={opening.paid} currency={currency} testId="opening-paid" />
                  {"reduced" in opening && Number(opening.reduced) > 0 && (
                    <span className="block text-xs font-normal text-muted-foreground">
                      and <Money value={opening.reduced} currency={currency} /> reduced by adjustments
                    </span>
                  )}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Still owed</dt>
                <dd className="font-semibold">
                  <Money value={opening.outstanding} currency={currency} testId="opening-outstanding" />
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Status</dt>
                <dd data-testid="opening-status">
                  <PaymentStatusBadge status={opening.paymentStatus} />
                </dd>
              </div>
            </dl>
            <p className="text-xs text-muted-foreground">
              {party === "shop" ? (
                <Link href={`/payments/adjustments/${opening.id}`} className="font-medium text-foreground hover:underline" data-testid="opening-number">
                  {opening.number}
                </Link>
              ) : (
                <span className="font-medium text-foreground" data-testid="opening-number">
                  {opening.number}
                </span>
              )}{" "}
              · entered {formatCalendarDate(opening.date)}
              {opening.note ? ` · ${opening.note}` : ""}
            </p>
            {party === "shop" ? (
              <p className="text-xs text-muted-foreground">
                Record payments for it with <span className="font-medium">Record payment</span>. A wrong amount is corrected by reversing {opening.number} (while nothing is paid against it) and adding the right one.
              </p>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-muted-foreground">
                  Pay it with <span className="font-medium">Pay supplier</span>. A wrong amount is corrected by voiding it (while nothing is paid against it) and adding the right one.
                </p>
                {Number(opening.paid) === 0 && (
                  <ReasonDialog
                    id={opening.id}
                    action={voidSupplierOpeningBalance}
                    trigger="Void opening balance"
                    icon={<Ban aria-hidden />}
                    title={`Void opening balance ${opening.number}?`}
                    description="It stays on record as voided with your reason, and stops counting as owed to the supplier. You can then add the correct amount."
                    confirmLabel="Void opening balance"
                  />
                )}
              </div>
            )}
          </>
        ) : (
          <p className="text-muted-foreground" data-testid="opening-none">
            No opening balance.
          </p>
        )}
        {props.party === "supplier" && props.voided.length > 0 && (
          <ul className="flex flex-col gap-1 border-t pt-3 text-xs text-muted-foreground" data-testid="opening-voided">
            {props.voided.map((v) => (
              <li key={v.id}>
                <span className="line-through">
                  {v.number} · <Money value={v.amount} currency={currency} />
                </span>{" "}
                voided {v.voided ? `${formatDateTime(v.voided.at)}${v.voided.by ? ` by ${v.voided.by}` : ""}: ${v.voided.reason}` : ""}
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
