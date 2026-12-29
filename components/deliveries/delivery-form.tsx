"use client";

import Link from "next/link";
import { type ReactNode, useRef, useState, useTransition } from "react";
import { AlertTriangle, ClipboardList, Info, Loader2, Lock, MapPin, PackagePlus, PencilLine, Phone, Store, Trash2, User } from "lucide-react";
import { cn } from "cn";
import { EmptyState } from "@/components/empty-state";
import { Field, FormSection, controlProps } from "@/components/forms/field";
import { FormAlert } from "@/components/forms/form-alert";
import { FreshOnNavigate, useFieldIds } from "@/components/forms/fresh-on-navigate";
import { SearchCombobox } from "@/components/forms/search-combobox";
import { useFormAction } from "@/components/forms/use-form-action";
import { ShopPendingOrders } from "@/components/orders/shop-pending-orders";
import { ProductImage } from "@/components/products/product-image";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { type DeliveryFormState, fetchDeliveryBatches, searchDeliveryProducts, searchDeliveryShops } from "@/lib/deliveries/actions";
import type { DeliveryBatch, DeliveryEditInfo, DeliveryFormPrefill, DeliveryProductOption, DeliveryShopOption } from "@/lib/deliveries/queries";
import { type AllocationFigures, PRICE_WARNING_TEXT, allocationFigures, deliveryTotals, marginPercent, priceWarnings } from "@/lib/deliveries/rules";
import { type Fixed, add, compare, parseFixed, subtract, toPlainString, zero } from "@/lib/fixed-decimal";
import { formatCalendarDate, formatMoney, formatQuantity, formatUnitPrice } from "@/lib/format";
import { PAYMENT_METHODS } from "@/lib/purchases/validation";
import type { OrderForDelivery } from "@/lib/orders/queries";

type Allocation = { batchId: string; quantity: string; distributorPrice: string; retailPrice: string; saveAsBatchPrices: boolean };
type Group = { key: string; product: DeliveryProductOption; batches: DeliveryBatch[] | null; loadError: string | null; allocations: Allocation[] };

/** Same money amount (2 dp), ignoring formatting ("2500" = "2500.00"). */
const sameMoney = (a: string | null, b: string | null) => {
  const x = a ? parseFixed(a, 2, 12) : null;
  const y = b ? parseFixed(b, 2, 12) : null;
  return x && y ? compare(x, y) === 0 : !x && !y;
};
const SOURCE_HINT = { batch: "Saved with this batch", "last-delivery": "From this product's last delivery" } as const;

const METHOD_LABEL: Record<(typeof PAYMENT_METHODS)[number], string> = { CASH: "Cash", BANK_TRANSFER: "Bank transfer", CARD: "Card", CHEQUE: "Cheque", OTHER: "Other" };

const plain = (value: Fixed) => toPlainString(value);

export function DeliveryForm(props: Parameters<typeof DeliveryFormInner>[0]) {
  return (
    <FreshOnNavigate>
      <DeliveryFormInner {...props} />
    </FreshOnNavigate>
  );
}

function DeliveryFormInner({
  action,
  requestId,
  today,
  currency,
  prefill,
  edit,
  order,
}: {
  action: (state: DeliveryFormState, formData: FormData) => Promise<DeliveryFormState>;
  requestId: string;
  today: string;
  currency: string;
  prefill: DeliveryFormPrefill;
  /** Editing a posted invoice (T121): same number, new revision; no payment fields, a reason instead. */
  edit?: DeliveryEditInfo;
  /** T132: delivering a shop order (its shop is fixed; what is still to deliver is pre-filled). */
  order?: OrderForDelivery;
}) {
  const { state, pending, onSubmit } = useFormAction(action, {} as DeliveryFormState);
  const fid = useFieldIds();
  const formRef = useRef<HTMLFormElement>(null);
  const errors = state.fieldErrors ?? {};
  const err = (key: string) => errors[key]?.[0];
  const money = (value: Fixed | string) => formatMoney(typeof value === "string" ? value : plain(value), currency);

  const [shop, setShop] = useState<DeliveryShopOption | null>(prefill.shop);
  const [groups, setGroups] = useState<Group[]>(() =>
    prefill.products.map((p, i) => ({ key: `prefill-${i}`, product: p.product, batches: p.batches, loadError: null, allocations: p.allocations })),
  );
  const [amountReceived, setAmountReceived] = useState("0");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [orderAfter, setOrderAfter] = useState<"keep" | "close">("keep");
  const [, startLoading] = useTransition();
  const editing = edit ?? null;

  const updateGroup = (key: string, change: (group: Group) => Group) => setGroups((all) => all.map((g) => (g.key === key ? change(g) : g)));
  const addProduct = (product: DeliveryProductOption) => {
    const key = `${product.id}-${Date.now()}`;
    setGroups((all) => [...all, { key, product, batches: null, loadError: null, allocations: [] }]);
    startLoading(async () => {
      try {
        const batches = await fetchDeliveryBatches(product.id, editing?.id);
        updateGroup(key, (g) => ({ ...g, batches }));
      } catch {
        updateGroup(key, (g) => ({ ...g, batches: [], loadError: "The batches couldn't be loaded. Remove the product and add it again." }));
      }
    });
  };
  const toggleBatch = (group: Group, batch: DeliveryBatch, on: boolean) =>
    updateGroup(group.key, (g) => {
      if (!on) return { ...g, allocations: g.allocations.filter((a) => a.batchId !== batch.id) };
      const order = (g.batches ?? []).map((b) => b.id);
      // Both prices start from the batch (entered on its purchase), else from the product's
      // last delivery; the owner can change them for this delivery.
      const next = [
        ...g.allocations,
        { batchId: batch.id, quantity: "", distributorPrice: batch.defaults.selling?.price ?? "", retailPrice: batch.defaults.retail?.price ?? "", saveAsBatchPrices: false },
      ];
      return { ...g, allocations: next.sort((a, b) => order.indexOf(a.batchId) - order.indexOf(b.batchId)) };
    });
  const setAllocation = (group: Group, batchId: string, patch: Partial<Allocation>) =>
    updateGroup(group.key, (g) => ({ ...g, allocations: g.allocations.map((a) => (a.batchId === batchId ? { ...a, ...patch } : a)) }));

  // Flatten to the submitted lines (one per batch allocation) and keep the
  // mapping, so a server error "lines.3.quantity" lands on the right input.
  const flat = groups.flatMap((group) =>
    group.allocations.map((allocation) => {
      const batch = group.batches?.find((b) => b.id === allocation.batchId) ?? null;
      return { group, allocation, batch };
    }),
  );
  const lineIndex = new Map(flat.map((f, i) => [`${f.group.key}:${f.allocation.batchId}`, i]));
  const linesPayload = JSON.stringify(flat.map(({ allocation }) => allocation));

  // Live figures with the same exact arithmetic as the server (never floats).
  const checks = flat.map(({ group, allocation, batch }) => {
    const qty = parseFixed(allocation.quantity, 3, 11);
    const available = batch ? parseFixed(batch.available, 3, 12) : null;
    let quantityProblem: string | null = null;
    if (allocation.quantity && !qty) quantityProblem = "Enter a number with up to 3 decimals.";
    else if (qty && !group.product.allowsDecimal && qty.units % 1000n !== 0n) quantityProblem = "This product's unit only allows whole numbers.";
    else if (qty && available && compare(qty, available) > 0) quantityProblem = `Only ${formatQuantity(batch!.available)} ${group.product.unit} available in this batch.`;
    const figures = batch && !quantityProblem ? allocationFigures({ ...allocation, unitCost: batch.unitCost }) : null;
    const warnings = batch ? priceWarnings({ distributorPrice: allocation.distributorPrice, retailPrice: allocation.retailPrice, unitCost: batch.unitCost }) : [];
    const after = qty && available && !quantityProblem ? subtract(available, qty) : null;
    return { quantityProblem, figures, warnings, after };
  });
  const complete = checks.map((c) => c.figures).filter((f): f is AllocationFigures => f !== null);
  const totals = deliveryTotals(complete);
  const incomplete = checks.length - complete.length;
  const margin = marginPercent(totals.profit, totals.total);
  const received = editing ? null : parseFixed(amountReceived || "0", 2, 12);
  // T132: money received pays this delivery first, then what the shop owed before (no advance payments).
  const previousOwed = !editing && shop ? (parseFixed(shop.outstanding, 2, 13) ?? zero(2)) : zero(2);
  const payable = add(previousOwed, totals.total);
  const outstandingAfter = received ? (compare(received, totals.total) >= 0 ? zero(2) : subtract(totals.total, received)) : null;
  const owesAfter = received && compare(received, payable) <= 0 ? subtract(payable, received) : null;
  // T132: the order's lines against what this delivery now carries.
  const nowByProduct = new Map<string, Fixed>();
  for (const { group, allocation } of flat) {
    const q = parseFixed(allocation.quantity, 3, 11);
    if (q) nowByProduct.set(group.product.id, add(nowByProduct.get(group.product.id) ?? zero(3), q));
  }
  const orderRows = (order?.lines ?? []).map((line) => {
    const now = nowByProduct.get(line.productId) ?? zero(3);
    const remaining = parseFixed(line.remaining, 3, 11) ?? zero(3);
    const left = subtract(remaining, now);
    return { ...line, now, left: left.units < 0n ? zero(3) : left };
  });
  const shortOfOrder = orderRows.some((r) => r.left.units > 0n);
  // Editing: payments and reductions already on the invoice stay. Below what was paid (T129),
  // the paid amount follows the new total: the excess comes off the receipts (handed back).
  const settled = editing ? add(parseFixed(editing.paid, 2, 12)!, parseFixed(editing.adjusted, 2, 12)!) : null;
  const adjustedOnInvoice = editing ? parseFixed(editing.adjusted, 2, 12)! : null;
  const paidExcess = settled && compare(totals.total, settled) < 0 ? subtract(settled, totals.total) : null;
  const outstandingAfterEdit = settled ? (paidExcess ? zero(2) : subtract(totals.total, settled)) : null;
  const productCount = groups.filter((g) => g.allocations.length > 0).length;
  const warningCount = checks.reduce((n, c) => n + c.warnings.length, 0);

  const review = () => {
    if (!shop) return setLocalError("Choose the shop you're delivering to.");
    if (flat.length === 0) return setLocalError("Add a product and tick the batch (or batches) to deliver from.");
    const problem = checks.findIndex((c) => c.quantityProblem || !c.figures);
    if (problem >= 0) {
      const { group, batch } = flat[problem];
      return setLocalError(
        checks[problem].quantityProblem
          ? `${group.product.nameEn}, batch ${batch?.number}: ${checks[problem].quantityProblem}`
          : `${group.product.nameEn}, batch ${batch?.number ?? ""}: enter the quantity, your selling price and the shop's retail price.`,
      );
    }
    if (editing) {
      if (adjustedOnInvoice && compare(totals.total, adjustedOnInvoice) < 0)
        return setLocalError(`The new total (${money(totals.total)}) is less than the balance reductions applied to this invoice (${money(adjustedOnInvoice)}). Reverse the reduction in Payments first.`);
      if (reason.trim().length < 3) return setLocalError("Say why the invoice is being changed (at least 3 characters).");
    } else {
      if (!received) return setLocalError("Enter the amount received now (0 if nothing was paid).");
      if (compare(received, payable) > 0)
        return setLocalError(previousOwed.units > 0n ? `The amount received can't be more than the shop owes with this delivery (${money(payable)}).` : "The amount received can't be more than the invoice total.");
    }
    setLocalError(null);
    setConfirmOpen(true);
  };

  return (
    <form ref={formRef} onSubmit={onSubmit} className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_20rem]" noValidate>
      <input type="hidden" name="requestId" value={requestId} />
      <input type="hidden" name="shopId" value={shop?.id ?? ""} />
      <input type="hidden" name="lines" value={linesPayload} />
      {order && (
        <>
          <input type="hidden" name="orderId" value={order.id} />
          <input type="hidden" name="orderAfter" value={orderAfter} />
        </>
      )}
      {editing && (
        <>
          <input type="hidden" name="deliveryId" value={editing.id} />
          <input type="hidden" name="revision" value={editing.revision} />
        </>
      )}

      <div className="flex min-w-0 flex-col gap-6">
        <FormAlert error={localError ?? state.error ?? err("form")} fieldErrorCount={Object.keys(errors).filter((k) => k !== "form").length} />
        {editing && (
          <p className="flex items-start gap-2 rounded-lg border border-foreground/30 bg-muted/40 px-3 py-2 text-sm" data-testid="editing-banner">
            <PencilLine className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>
              Editing invoice <span className="font-medium">{editing.number}</span>. Saving keeps its number: the old lines&apos; stock goes back to their batches, the lines
              below take theirs, and the totals, the shop&apos;s balance and the reports follow. Every change is kept in the invoice&apos;s edit history.
            </span>
          </p>
        )}
        {order && (
          <section className="flex flex-col gap-3 rounded-xl border border-foreground/30 bg-muted/30 p-4" data-testid="order-banner" aria-labelledby={fid("order-title")}>
            <h2 id={fid("order-title")} className="flex items-center gap-2 text-sm font-semibold">
              <ClipboardList className="size-4" aria-hidden />
              Delivering order {order.number} · ordered {formatCalendarDate(order.date)}
            </h2>
            <p className="text-sm text-muted-foreground">
              What is still to deliver is filled in below on each product&apos;s oldest batches with stock, at the order&apos;s prices. Check and change any batch, quantity or price, remove
              products or add others: the invoice is what you deliver now. The order keeps what was ordered.
            </p>
            <div className="overflow-x-auto rounded-lg border bg-card">
              <table className="w-full text-sm" data-testid="order-progress">
                <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2 font-medium">Product</th>
                    <th className="px-3 py-2 text-right font-medium">Ordered</th>
                    <th className="px-3 py-2 text-right font-medium">Delivered before</th>
                    <th className="px-3 py-2 text-right font-medium">Now</th>
                    <th className="px-3 py-2 text-right font-medium">Still to deliver</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {orderRows.map((r) => (
                    <tr key={r.productId} data-testid="order-progress-row">
                      <td className="px-3 py-2">{r.name}</td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {formatQuantity(r.ordered)} {r.unit}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">{formatQuantity(r.delivered)}</td>
                      <td className="px-3 py-2 text-right font-medium tabular-nums" data-testid="order-progress-now">
                        {formatQuantity(plain(r.now))}
                      </td>
                      <td className={cn("px-3 py-2 text-right tabular-nums", r.left.units > 0n && "font-medium text-status-warning")} data-testid="order-progress-left">
                        {formatQuantity(plain(r.left))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {order.outOfStock.length > 0 && (
              <p className="flex items-start gap-1.5 text-sm" data-testid="order-out-of-stock">
                <AlertTriangle className="mt-0.5 size-4 shrink-0 text-status-warning" aria-hidden />
                No stock now for: {order.outOfStock.map((p) => `${p.name} (${formatQuantity(p.remaining)} ${p.unit})`).join(", ")}.
              </p>
            )}
            {order.short.length > 0 && (
              <p className="flex items-start gap-1.5 text-sm" data-testid="order-short-stock">
                <AlertTriangle className="mt-0.5 size-4 shrink-0 text-status-warning" aria-hidden />
                Not enough stock for all of: {order.short.map((p) => `${p.name} (${formatQuantity(p.short)} ${p.unit} short)`).join(", ")}. What is in stock is filled in.
              </p>
            )}
            {shortOfOrder && (
              <fieldset className="grid gap-2 sm:grid-cols-2" data-testid="order-after">
                <legend className="mb-1.5 text-sm font-medium">This delivery is less than what is still to deliver. The rest:</legend>
                {(
                  [
                    { value: "keep", title: "Keep it pending", hint: "The order stays Partially delivered; deliver the rest on a later visit." },
                    { value: "close", title: "Close the order", hint: "The rest is not needed; the order becomes Delivered." },
                  ] as const
                ).map((option) => (
                  <label key={option.value} className={cn("flex cursor-pointer items-start gap-2.5 rounded-lg border bg-card px-3 py-2", orderAfter === option.value ? "border-foreground/40" : "")}>
                    <input type="radio" name="orderAfterChoice" value={option.value} checked={orderAfter === option.value} onChange={() => setOrderAfter(option.value)} className="mt-1 size-4 accent-foreground" />
                    <span className="flex flex-col">
                      <span className="text-sm font-medium">{option.title}</span>
                      <span className="text-xs text-muted-foreground">{option.hint}</span>
                    </span>
                  </label>
                ))}
              </fieldset>
            )}
          </section>
        )}
        {shop && !editing && !order && <ShopPendingOrders shopId={shop.id} currency={currency} />}
        {prefill.fromNumber && (
          <p className="flex items-start gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-sm text-muted-foreground" data-testid="copied-from">
            <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
            Started from voided invoice {prefill.fromNumber}. Quantities are limited to what each batch still holds; check every line before confirming.
          </p>
        )}

        {/* ------------------------------------------------------------ shop --- */}
        <section className="flex flex-col gap-3 rounded-xl border bg-card p-4" aria-labelledby={fid("shop-title")}>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 id={fid("shop-title")} className="text-sm font-semibold">
              Shop
            </h2>
            {!shop && !editing && (
              <Link href="/shops/new?then=delivery" className="text-sm font-medium text-muted-foreground hover:text-foreground hover:underline">
                + New shop
              </Link>
            )}
          </div>
          {shop ? (
            <div className="flex flex-col gap-3 rounded-lg border bg-muted/30 p-3 sm:flex-row sm:items-start sm:justify-between" data-testid="delivery-shop">
              <div className="flex min-w-0 flex-col gap-1 text-sm">
                <span className="flex items-center gap-2 text-base font-semibold">
                  <Store className="size-4 text-muted-foreground" aria-hidden />
                  {shop.name}
                </span>
                {shop.ownerName && (
                  <span className="flex items-center gap-2 text-muted-foreground">
                    <User className="size-3.5" aria-hidden />
                    {shop.ownerName}
                  </span>
                )}
                {shop.phone && (
                  <span className="flex items-center gap-2 text-muted-foreground">
                    <Phone className="size-3.5" aria-hidden />
                    {shop.phone}
                  </span>
                )}
                {(shop.address || shop.city) && (
                  <span className="flex items-start gap-2 text-muted-foreground">
                    <MapPin className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                    {[shop.address, shop.city].filter(Boolean).join(", ")}
                  </span>
                )}
              </div>
              <div className="flex shrink-0 flex-col items-start gap-2 sm:items-end">
                <span className="text-xs text-muted-foreground">{editing ? "Shop's outstanding now (includes this invoice)" : "Outstanding before this delivery"}</span>
                <span className="text-lg font-semibold tabular-nums" data-testid="delivery-shop-outstanding">
                  {formatMoney(shop.outstanding, currency)}
                </span>
                <span className="text-xs text-muted-foreground">
                  {shop.openInvoices === 0 ? "No unpaid invoices" : `${shop.openInvoices} unpaid invoice${shop.openInvoices === 1 ? "" : "s"}`}
                </span>
                {order ? (
                  <span className="flex max-w-56 items-start gap-1.5 text-xs text-muted-foreground sm:text-right" data-testid="shop-locked">
                    <Lock className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                    The shop of order {order.number}.
                  </span>
                ) : editing?.shopLocked ? (
                  <span className="flex max-w-56 items-start gap-1.5 text-xs text-muted-foreground sm:text-right" data-testid="shop-locked">
                    <Lock className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                    Payments are recorded on this invoice for this shop, so the shop can&apos;t be changed.
                  </span>
                ) : (
                  <Button type="button" variant="outline" size="sm" onClick={() => setShop(null)}>
                    Change shop
                  </Button>
                )}
              </div>
            </div>
          ) : (
            <SearchCombobox<DeliveryShopOption>
              label="Search shops"
              placeholder="Search shop name, owner, town or phone"
              search={searchDeliveryShops}
              getKey={(s) => s.id}
              onSelect={setShop}
              invalid={Boolean(err("shopId"))}
              describedBy={err("shopId") ? fid("shopId-error") : undefined}
              emptyText="No active shops match. Use “New shop” to add one."
              renderOption={(s) => (
                <span className="flex items-center justify-between gap-3">
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate font-medium">{s.name}</span>
                    <span className="truncate text-xs text-muted-foreground">{[s.ownerName, s.city, s.phone].filter(Boolean).join(" · ") || "No contact details"}</span>
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{Number(s.outstanding) > 0 ? `Owes ${formatMoney(s.outstanding, currency)}` : "No balance"}</span>
                </span>
              )}
            />
          )}
          {err("shopId") && (
            <p id={fid("shopId-error")} className="text-sm text-destructive">
              {err("shopId")}
            </p>
          )}
        </section>

        {/* -------------------------------------------------------- products --- */}
        <section className="flex flex-col gap-4 rounded-xl border bg-card p-4" aria-labelledby={fid("products-title")}>
          <div className="flex flex-col gap-1">
            <h2 id={fid("products-title")} className="text-sm font-semibold">
              Products and batches
            </h2>
            <p className="text-sm text-muted-foreground">
              Add a product, then tick the exact batch (or batches) to deliver from. Each batch keeps its own buying price; nothing is chosen for you.
            </p>
          </div>
          <SearchCombobox<DeliveryProductOption>
            label="Search products to deliver"
            placeholder="Add a product: search English or Sinhala name, or code"
            search={searchDeliveryProducts}
            getKey={(p) => p.id}
            onSelect={addProduct}
            disabledReason={(p) => (groups.some((g) => g.product.id === p.id) ? "Already on this delivery" : null)}
            emptyText="No products with stock match. Only active products with received stock can be delivered."
            renderOption={(p) => (
              <span className="flex items-center gap-3">
                <ProductImage url={p.imageUrl} alt={p.nameEn} size={36} className="size-9 rounded-md" />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate font-medium">
                    {p.nameEn}
                    {p.nameSi && (
                      <span className="ml-2 font-normal text-muted-foreground" lang="si">
                        {p.nameSi}
                      </span>
                    )}
                  </span>
                  <span className="truncate text-xs text-muted-foreground">{[p.sku, `${p.batches} batch${p.batches === 1 ? "" : "es"}`].filter(Boolean).join(" · ")}</span>
                </span>
                <span className="shrink-0 text-xs font-medium tabular-nums">
                  {formatQuantity(p.available)} {p.unit}
                </span>
              </span>
            )}
          />
          {err("lines") && (
            <p className="text-sm text-destructive" role="alert">
              {err("lines")}
            </p>
          )}

          {groups.length === 0 ? (
            <div className="rounded-xl border border-dashed">
              <EmptyState icon={PackagePlus} title="No products yet" description="Search above to add the products you're delivering." compact />
            </div>
          ) : (
            <ol className="flex flex-col gap-4">
              {groups.map((group, index) => (
                <ProductGroup
                  key={group.key}
                  index={index}
                  group={group}
                  currency={currency}
                  fid={fid}
                  lineIndex={lineIndex}
                  checks={checks}
                  errors={errors}
                  onRemove={() => setGroups((all) => all.filter((g) => g.key !== group.key))}
                  onToggle={(batch, on) => toggleBatch(group, batch, on)}
                  onChange={(batchId, patch) => setAllocation(group, batchId, patch)}
                />
              ))}
            </ol>
          )}
        </section>

        {/* --------------------------------------------------------- details --- */}
        <div className="flex flex-col gap-6 rounded-xl border bg-card p-4">
          <FormSection title="Invoice" description={editing ? `The invoice keeps its number ${editing.number}.` : "The invoice number is created when you confirm."}>
            <Field id={fid("deliveryDate")} label="Delivery date" required error={err("deliveryDate")}>
              <Input {...controlProps(fid("deliveryDate"), err("deliveryDate"), false, "deliveryDate")} type="date" defaultValue={editing?.date ?? today} max={today} />
            </Field>
            <div className="hidden sm:block" />
            <Field id={fid("invoiceNote")} label="Note on the invoice" error={err("invoiceNote")} hint="Printed on the shop's invoice.">
              <Textarea {...controlProps(fid("invoiceNote"), err("invoiceNote"), true, "invoiceNote")} defaultValue={prefill.invoiceNote} maxLength={500} rows={2} />
            </Field>
            <Field id={fid("internalNotes")} label="Internal note" error={err("internalNotes")} hint="Owner only. Never printed.">
              <Textarea {...controlProps(fid("internalNotes"), err("internalNotes"), true, "internalNotes")} defaultValue={editing?.internalNotes} maxLength={1000} rows={2} />
            </Field>
          </FormSection>
          {editing ? (
            <FormSection title="Change" description="Payments stay on the invoice as they are. If the new total is below what was paid, the paid amount comes down to the new total: the receipt is replaced by a smaller one and the difference is recorded as handed back to the shop.">
              <Field id={fid("editReason")} label="Reason for the change" required error={err("editReason")} hint="Kept in the invoice's edit history." className="sm:col-span-2">
                <Textarea {...controlProps(fid("editReason"), err("editReason"), true, "editReason")} value={reason} onChange={(event) => setReason(event.target.value)} maxLength={500} rows={2} />
              </Field>
              <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 rounded-lg border bg-muted/30 px-3 py-2 text-sm sm:col-span-2" data-testid="edit-payments">
                <dt className="text-muted-foreground">Already paid</dt>
                <dd className="text-right tabular-nums">{money(editing.paid)}</dd>
                {settled && compare(settled, parseFixed(editing.paid, 2, 12)!) !== 0 && (
                  <>
                    <dt className="text-muted-foreground">Balance reductions</dt>
                    <dd className="text-right tabular-nums">{money(editing.adjusted)}</dd>
                  </>
                )}
              </dl>
            </FormSection>
          ) : (
          <FormSection
            title="Payment now"
            description="Full, part or nothing (0). It pays this delivery first, then what the shop owed before; never more than the total payable."
          >
            <Field id={fid("amountReceived")} label="Amount received now" error={err("amountReceived")}>
              <Input
                {...controlProps(fid("amountReceived"), err("amountReceived"), false, "amountReceived")}
                value={amountReceived}
                onChange={(event) => setAmountReceived(event.target.value)}
                inputMode="decimal"
                autoComplete="off"
                className="text-right tabular-nums"
              />
            </Field>
            <Field id={fid("paymentMethod")} label="Payment method" error={err("paymentMethod")}>
              <NativeSelect {...controlProps(fid("paymentMethod"), err("paymentMethod"), false, "paymentMethod")} defaultValue="CASH">
                {PAYMENT_METHODS.map((method) => (
                  <option key={method} value={method}>
                    {METHOD_LABEL[method]}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            <Field id={fid("paymentReference")} label="Payment reference" error={err("paymentReference")} hint="Cheque or transfer number.">
              <Input {...controlProps(fid("paymentReference"), err("paymentReference"), true, "paymentReference")} maxLength={100} autoComplete="off" />
            </Field>
          </FormSection>
          )}
        </div>
      </div>

      {/* ----------------------------------------------------------- summary --- */}
      <aside className="flex flex-col gap-4 rounded-xl border bg-card p-4 xl:sticky xl:top-20" aria-label="Delivery summary" data-testid="delivery-summary">
        <h2 className="text-sm font-semibold">Summary</h2>
        <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1.5 text-sm">
          <dt className="text-muted-foreground">Products</dt>
          <dd className="text-right tabular-nums">{productCount}</dd>
          <dt className="text-muted-foreground">Batch lines</dt>
          <dd className="text-right tabular-nums">{flat.length}</dd>
          <dt className="text-muted-foreground">Total quantity (all units)</dt>
          <dd className="text-right tabular-nums" data-testid="delivery-quantity">
            {formatQuantity(plain(totals.quantity))}
          </dd>
          <dt className="text-muted-foreground">Subtotal</dt>
          <dd className="text-right tabular-nums" data-testid="delivery-subtotal">
            {money(totals.total)}
          </dd>
          <dt className="border-t pt-1.5 font-semibold">Invoice total</dt>
          <dd className="border-t pt-1.5 text-right text-base font-semibold tabular-nums" data-testid="delivery-total">
            {money(totals.total)}
          </dd>
          {editing ? (
            <>
              <dt className="text-muted-foreground">Total before this edit</dt>
              <dd className="text-right tabular-nums" data-testid="edit-total-before">
                {money(editing.total)}
              </dd>
              <dt className="text-muted-foreground">Already paid or reduced</dt>
              <dd className="text-right tabular-nums">{settled ? money(settled) : "—"}</dd>
              <dt className="text-muted-foreground">Outstanding after this edit</dt>
              <dd className={cn("text-right font-medium tabular-nums", outstandingAfterEdit && outstandingAfterEdit.units < 0n && "text-destructive")} data-testid="delivery-outstanding">
                {outstandingAfterEdit ? money(outstandingAfterEdit) : "—"}
              </dd>
              {paidExcess && (
                <>
                  <dt className="text-muted-foreground">Paid comes down by (handed back)</dt>
                  <dd className="text-right font-medium tabular-nums" data-testid="edit-paid-excess">
                    {money(paidExcess)}
                  </dd>
                </>
              )}
            </>
          ) : (
            <>
              <dt className="text-muted-foreground">Previous outstanding</dt>
              <dd className="text-right tabular-nums" data-testid="delivery-previous">
                {money(previousOwed)}
              </dd>
              <dt className="text-muted-foreground">Total payable</dt>
              <dd className="text-right font-medium tabular-nums" data-testid="delivery-payable">
                {money(payable)}
              </dd>
              <dt className="text-muted-foreground">Received now</dt>
              <dd className="text-right tabular-nums">{received ? money(received) : "—"}</dd>
              <dt className="text-muted-foreground">Unpaid on this delivery</dt>
              <dd className="text-right font-medium tabular-nums" data-testid="delivery-outstanding">
                {outstandingAfter ? money(outstandingAfter) : "—"}
              </dd>
              <dt className="border-t pt-1.5 font-semibold">Shop owes after</dt>
              <dd className={cn("border-t pt-1.5 text-right font-semibold tabular-nums", !owesAfter && received && "text-destructive")} data-testid="delivery-owes-after">
                {owesAfter ? money(owesAfter) : "—"}
              </dd>
            </>
          )}
        </dl>
        <div className="flex flex-col gap-1.5 rounded-lg border border-dashed p-3 text-sm" data-testid="delivery-internal">
          <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">Owner only, not on the invoice</p>
          <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1">
            <dt className="text-muted-foreground">Cost of goods (batch prices)</dt>
            <dd className="text-right tabular-nums" data-testid="delivery-cogs">
              {money(totals.cost)}
            </dd>
            <dt className="text-muted-foreground">Gross profit</dt>
            <dd className={cn("text-right font-medium tabular-nums", totals.profit.units < 0n && "text-destructive")} data-testid="delivery-profit">
              {money(totals.profit)}
              {margin !== null && <span className="text-xs font-normal text-muted-foreground"> ({margin.toFixed(1)}%)</span>}
            </dd>
          </dl>
        </div>
        <dl className="grid grid-cols-[1fr_auto] gap-x-4 text-sm">
          <dt className="text-muted-foreground">Shop potential profit (estimate)</dt>
          <dd className="text-right tabular-nums" data-testid="delivery-shop-profit">
            {money(totals.shopProfit)}
          </dd>
        </dl>
        {incomplete > 0 && (
          <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
            <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            {incomplete} batch line{incomplete === 1 ? "" : "s"} without a valid quantity and prices {incomplete === 1 ? "isn't" : "aren't"} counted yet.
          </p>
        )}
        {warningCount > 0 && (
          <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-status-warning" aria-hidden />
            {warningCount} price warning{warningCount === 1 ? "" : "s"} to check.
          </p>
        )}
        <div className="flex flex-col gap-2">
          <Button type="button" className="h-10" onClick={review} disabled={pending}>
            {pending && <Loader2 className="animate-spin" aria-hidden />}
            {pending ? (editing ? "Saving changes…" : "Saving delivery…") : editing ? "Review changes" : "Review delivery"}
          </Button>
          <Button asChild variant="outline" className="h-9">
            <Link href={editing ? `/deliveries/${editing.id}` : order ? `/orders/${order.id}` : "/deliveries"}>Cancel</Link>
          </Button>
        </div>
      </aside>

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent className="sm:max-w-2xl">
          <AlertDialogHeader>
            <AlertDialogTitle>{editing ? `Save changes to ${editing.number}?` : `Confirm delivery to ${shop?.name}?`}</AlertDialogTitle>
            <AlertDialogDescription>
              {editing
                ? "The old lines' stock goes back to their batches and these lines take theirs from exactly these batches. The invoice keeps its number; its payments stay as they are."
                : "Stock is taken out of exactly these batches and the invoice is created. You can edit it later; every change is kept in its history."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="max-h-[50vh] overflow-auto rounded-lg border" data-testid="delivery-review">
            <table className="w-full text-sm">
              <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 font-medium">Product · batch</th>
                  <th className="px-3 py-2 text-right font-medium">Qty</th>
                  <th className="px-3 py-2 text-right font-medium">Price</th>
                  <th className="px-3 py-2 text-right font-medium">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {flat.map(({ group, allocation, batch }, i) => (
                  <tr key={`${group.key}:${allocation.batchId}`} data-testid="review-line">
                    <td className="px-3 py-2">
                      <span className="block font-medium">{group.product.nameEn}</span>
                      <span className="block font-mono text-xs text-muted-foreground">{batch?.number}</span>
                      {checks[i].warnings.map((w) => (
                        <span key={w} className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground">
                          <AlertTriangle className="size-3 shrink-0 text-status-warning" aria-hidden />
                          {PRICE_WARNING_TEXT[w]}
                        </span>
                      ))}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {formatQuantity(allocation.quantity)} {group.product.unit}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{formatUnitPrice(allocation.distributorPrice)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{checks[i].figures ? money(checks[i].figures!.total) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <dl className="ml-auto grid w-full max-w-xs grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-sm">
            <dt className="font-semibold">Invoice total</dt>
            <dd className="text-right font-semibold tabular-nums" data-testid="review-total">
              {money(totals.total)}
            </dd>
            {editing ? (
              <>
                <dt className="text-muted-foreground">Total before</dt>
                <dd className="text-right tabular-nums" data-testid="review-total-before">
                  {money(editing.total)}
                </dd>
                <dt className="text-muted-foreground">Outstanding after</dt>
                <dd className="text-right tabular-nums">{outstandingAfterEdit ? money(outstandingAfterEdit) : "—"}</dd>
              </>
            ) : (
              <>
                <dt className="text-muted-foreground">Previous outstanding</dt>
                <dd className="text-right tabular-nums">{money(previousOwed)}</dd>
                <dt className="text-muted-foreground">Total payable</dt>
                <dd className="text-right tabular-nums">{money(payable)}</dd>
                <dt className="text-muted-foreground">Received now</dt>
                <dd className="text-right tabular-nums">{received ? money(received) : "—"}</dd>
                <dt className="text-muted-foreground">Shop owes after</dt>
                <dd className="text-right font-medium tabular-nums" data-testid="review-owes-after">
                  {owesAfter ? money(owesAfter) : "—"}
                </dd>
                {order && shortOfOrder && (
                  <>
                    <dt className="text-muted-foreground">Rest of {order.number}</dt>
                    <dd className="text-right" data-testid="review-order-after">
                      {orderAfter === "keep" ? "Kept pending" : "Order closed"}
                    </dd>
                  </>
                )}
              </>
            )}
            <dt className="text-muted-foreground">Gross profit (owner only)</dt>
            <dd className="text-right tabular-nums">{money(totals.profit)}</dd>
          </dl>
          <AlertDialogFooter>
            <AlertDialogCancel>Go back</AlertDialogCancel>
            <Button
              type="button"
              onClick={() => {
                setConfirmOpen(false);
                formRef.current?.requestSubmit();
              }}
            >
              {editing ? "Save changes" : "Confirm delivery"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </form>
  );
}

type Check = { quantityProblem: string | null; figures: AllocationFigures | null; warnings: ReturnType<typeof priceWarnings>; after: Fixed | null };

function ProductGroup({
  index,
  group,
  currency,
  fid,
  lineIndex,
  checks,
  errors,
  onRemove,
  onToggle,
  onChange,
}: {
  index: number;
  group: Group;
  currency: string;
  fid: (name: string) => string;
  lineIndex: Map<string, number>;
  checks: Check[];
  errors: Record<string, string[] | undefined>;
  onRemove: () => void;
  onToggle: (batch: DeliveryBatch, on: boolean) => void;
  onChange: (batchId: string, patch: Partial<Allocation>) => void;
}) {
  const { product } = group;
  return (
    <li className="rounded-xl border bg-background" data-testid="delivery-product">
      <div className="flex items-start justify-between gap-3 border-b p-3">
        <div className="flex min-w-0 items-center gap-3">
          <ProductImage url={product.imageUrl} alt={product.nameEn} size={48} className="size-12 rounded-lg" />
          <div className="flex min-w-0 flex-col">
            <span className="font-medium">
              {index + 1}. {product.nameEn}
              {product.nameSi && (
                <span className="ml-2 font-normal text-muted-foreground" lang="si">
                  {product.nameSi}
                </span>
              )}
            </span>
            <span className="text-xs text-muted-foreground">
              {[product.sku, `${formatQuantity(product.available)} ${product.unit} in stock`].filter(Boolean).join(" · ")}
            </span>
          </div>
        </div>
        <Button type="button" variant="ghost" size="icon" onClick={onRemove} aria-label={`Remove ${product.nameEn}`}>
          <Trash2 />
        </Button>
      </div>

      <div className="flex flex-col gap-2 p-3">
        {group.batches === null ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" aria-hidden />
            Loading batches…
          </p>
        ) : group.loadError ? (
          <p className="text-sm text-destructive">{group.loadError}</p>
        ) : group.batches.length === 0 ? (
          <p className="text-sm text-muted-foreground">No batch of this product has stock left.</p>
        ) : (
          <>
            <p className="text-xs text-muted-foreground">
              {group.batches.length === 1 ? "1 batch with stock." : `${group.batches.length} batches with stock, oldest received first.`} Tick each batch you deliver from.
            </p>
            {group.batches.map((batch) => {
              const allocation = group.allocations.find((a) => a.batchId === batch.id) ?? null;
              const i = allocation ? lineIndex.get(`${group.key}:${batch.id}`) : undefined;
              return (
                <BatchRow
                  key={batch.id}
                  batch={batch}
                  unit={product.unit}
                  allowsDecimal={product.allowsDecimal}
                  allocation={allocation}
                  check={i === undefined ? null : checks[i]}
                  serverError={(field) => (i === undefined ? undefined : errors[`lines.${i}.${field}`]?.[0])}
                  currency={currency}
                  fid={(name) => fid(`${group.key}-${batch.id}-${name}`)}
                  onToggle={(on) => onToggle(batch, on)}
                  onChange={(patch) => onChange(batch.id, patch)}
                />
              );
            })}
          </>
        )}
      </div>
    </li>
  );
}

function BatchRow({
  batch,
  unit,
  allowsDecimal,
  allocation,
  check,
  serverError,
  currency,
  fid,
  onToggle,
  onChange,
}: {
  batch: DeliveryBatch;
  unit: string;
  allowsDecimal: boolean;
  allocation: Allocation | null;
  check: Check | null;
  serverError: (field: string) => string | undefined;
  currency: string;
  fid: (name: string) => string;
  onToggle: (on: boolean) => void;
  onChange: (patch: Partial<Allocation>) => void;
}) {
  const money = (value: Fixed) => formatMoney(plain(value), currency);
  const { selling, retail } = batch.defaults;
  // The shop retail price on this line differs from the batch's: offer to keep it for future deliveries.
  const pricesChanged = Boolean(allocation && allocation.retailPrice && !sameMoney(allocation.retailPrice, batch.retailPrice));
  const sourceHint = (value: string | undefined, def: typeof selling) => (def && value !== undefined && sameMoney(value, def.price) ? SOURCE_HINT[def.from] : undefined);
  const figures = check?.figures ?? null;
  const margin = figures ? marginPercent(figures.profit, figures.total) : null;
  return (
    <div className={cn("rounded-lg border", allocation ? "border-foreground/40 bg-muted/30" : "")} data-testid="delivery-batch">
      <label className="flex cursor-pointer items-start gap-3 px-3 py-2.5">
        <input
          type="checkbox"
          checked={allocation !== null}
          onChange={(event) => onToggle(event.target.checked)}
          className="mt-1 size-4 accent-foreground"
          aria-label={`Deliver from batch ${batch.number}, ${formatQuantity(batch.available)} ${unit} available`}
          aria-invalid={serverError("batchId") ? true : undefined}
        />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex flex-wrap items-baseline justify-between gap-x-3">
            <span className="font-mono text-sm font-medium">{batch.number}</span>
            <span className="text-sm font-medium tabular-nums" data-testid="delivery-batch-available">
              {formatQuantity(batch.available)} {unit} available
            </span>
          </span>
          <span className="text-xs text-muted-foreground">
            Buying price <span className="font-medium text-foreground tabular-nums">{formatUnitPrice(batch.unitCost)}</span>
            {batch.retailPrice && <> · shop retail {formatUnitPrice(batch.retailPrice)}</>} · received {batch.receivedDay ? formatCalendarDate(batch.receivedDay) : "—"}
          </span>
          <span className="truncate text-xs text-muted-foreground">
            {batch.supplierName} · {batch.purchaseNumber}
          </span>
          {serverError("batchId") && <span className="text-xs text-destructive">{serverError("batchId")}</span>}
        </span>
      </label>

      {allocation && (
        <div className="flex flex-col gap-3 border-t px-3 pt-3 pb-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <AmountInput
              id={fid("quantity")}
              label={`Quantity (${unit})`}
              value={allocation.quantity}
              inputMode={allowsDecimal ? "decimal" : "numeric"}
              error={serverError("quantity") ?? check?.quantityProblem ?? undefined}
              hint={check?.after ? `${formatQuantity(plain(check.after))} ${unit} left in this batch after delivery` : undefined}
              onChange={(quantity) => onChange({ quantity })}
              autoFocus={allocation.quantity === ""}
            />
            <AmountInput
              id={fid("distributor")}
              label="Your price / unit"
              value={allocation.distributorPrice}
              error={serverError("distributorPrice")}
              hint={sourceHint(allocation.distributorPrice, selling)}
              onChange={(distributorPrice) => onChange({ distributorPrice })}
            />
            <AmountInput
              id={fid("retail")}
              label="Shop retail price / unit"
              value={allocation.retailPrice}
              error={serverError("retailPrice")}
              hint={sourceHint(allocation.retailPrice, retail) ?? (retail ? undefined : "No retail price saved for this product yet: enter it")}
              onChange={(retailPrice) => onChange({ retailPrice })}
            />
          </div>
          {pricesChanged && (
            <label className="flex items-start gap-2 text-xs text-muted-foreground" data-testid="save-batch-prices">
              <input
                type="checkbox"
                className="mt-0.5 size-4 accent-foreground"
                checked={allocation.saveAsBatchPrices}
                onChange={(event) => onChange({ saveAsBatchPrices: event.target.checked })}
              />
              <span>
                Use this shop retail price for <span className="font-medium text-foreground">future deliveries from batch {batch.number}</span>. Invoices already issued keep
                their own prices.
              </span>
            </label>
          )}
          {check && check.warnings.length > 0 && (
            <ul className="flex flex-col gap-0.5" data-testid="price-warnings">
              {check.warnings.map((w) => (
                <li key={w} className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <AlertTriangle className="size-3.5 shrink-0 text-status-warning" aria-hidden />
                  {PRICE_WARNING_TEXT[w]}
                </li>
              ))}
            </ul>
          )}
          <dl className="grid grid-cols-2 gap-x-4 gap-y-1 rounded-md bg-background px-3 py-2 text-xs sm:grid-cols-4" data-testid="allocation-figures">
            <Figure label="Line total" value={figures ? money(figures.total) : "—"} testId="allocation-total" strong />
            <Figure label="Cost (this batch)" value={figures ? money(figures.cost) : "—"} testId="allocation-cost" />
            <Figure
              label="Gross profit"
              value={figures ? `${money(figures.profit)}${margin !== null ? ` (${margin.toFixed(1)}%)` : ""}` : "—"}
              testId="allocation-profit"
              negative={Boolean(figures && figures.profit.units < 0n)}
            />
            <Figure label="Shop margin (estimate)" value={figures ? money(figures.shopProfit) : "—"} testId="allocation-shop-profit" />
          </dl>
        </div>
      )}
    </div>
  );
}

function Figure({ label, value, testId, strong, negative }: { label: string; value: string; testId: string; strong?: boolean; negative?: boolean }) {
  return (
    <div className="flex flex-col">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className={cn("tabular-nums", strong && "text-sm font-semibold", negative && "text-destructive")} data-testid={testId}>
        {value}
      </dd>
    </div>
  );
}

function AmountInput({
  id,
  label,
  value,
  error,
  hint,
  action,
  inputMode = "decimal",
  onChange,
  autoFocus,
}: {
  id: string;
  label: string;
  value: string;
  error?: string;
  hint?: string;
  action?: ReactNode;
  inputMode?: "decimal" | "numeric";
  onChange: (value: string) => void;
  autoFocus?: boolean;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <Input
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        inputMode={inputMode}
        autoComplete="off"
        autoFocus={autoFocus}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : hint ? `${id}-hint` : undefined}
        className="h-9 text-right tabular-nums"
      />
      {error ? (
        <span id={`${id}-error`} className="text-xs text-destructive">
          {error}
        </span>
      ) : hint ? (
        <span id={`${id}-hint`} className="text-xs text-muted-foreground">
          {hint}
        </span>
      ) : null}
      {action}
    </div>
  );
}
