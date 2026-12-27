import { add, compare, lineTotal, parseFixed, toPlainString as fmt, zero } from "@/lib/fixed-decimal";
import { isCalendarDay } from "@/lib/time";

/**
 * Server-side validation of the purchase form. Returns either clean values
 * (decimal strings ready for PostgreSQL NUMERIC) or field errors keyed like
 * "supplierId" / "lines.2.quantity" for the form to show next to each input.
 */

export const MAX_LINES = 100;
const MAX_MONEY = parseFixed("999999999999.99", 2)!; // NUMERIC(14,2)
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const PAYMENT_METHODS = ["CASH", "BANK_TRANSFER", "CARD", "CHEQUE", "OTHER"] as const;
export type PaymentMethodValue = (typeof PAYMENT_METHODS)[number];

export type LineInput = { productId: string; quantity: string; unitCost: string; recommendedRetailPrice: string };

export type ValidLine = {
  productId: string;
  quantity: string; // 3 dp
  unitCost: string; // 4 dp
  /** Always 0.00: purchases no longer carry a selling price (owner's decision); kept for the NOT NULL column. */
  recommendedUnitPrice: string;
  recommendedRetailPrice: string | null; // 2 dp; null = not entered
  lineTotal: string; // 2 dp
};

export type ValidPurchase = {
  supplierId: string;
  purchaseDate: string;
  supplierInvoiceRef: string | null;
  notes: string | null;
  lines: ValidLine[];
  total: string;
};

/**
 * Payment when the order is placed. alreadyPaid (T122): the goods were paid for
 * outside the ERP before being recorded - the purchase is settled in full with
 * no payment, no cash and nothing owed (amount is then 0, no method).
 */
export type ValidPayment = { amount: string; method: PaymentMethodValue | null; reference: string | null; alreadyPaid: boolean };

/** Form value of the "Already paid (Paid before ERP)" payment choice. */
export const ALREADY_PAID = "already-paid";

/**
 * How a purchase is paid when the order is placed (form value "paymentKind"):
 *   full          Pay now: the whole total, one supplier payment + Money Out
 *   partial       Partially paid: the amount entered (more than 0, less than the total)
 *   credit        Credit / Unpaid: nothing now, the total is owed to the supplier
 *   already-paid  Already paid before the ERP (T122): settled, no cash, nothing owed
 * Missing (older pages): the amount entered, 0 to the total, as before.
 */
export const PAYMENT_KINDS = ["full", "partial", "credit", ALREADY_PAID] as const;
export type PaymentKindValue = (typeof PAYMENT_KINDS)[number];

type Errors = Record<string, string[]>;

const text = (value: FormDataEntryValue | null) => (typeof value === "string" ? value.normalize("NFC").trim() : "");

function parseLines(raw: string): LineInput[] | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    return parsed.map((item) => {
      const line = (item ?? {}) as Record<string, unknown>;
      const str = (key: string) => (typeof line[key] === "string" ? (line[key] as string).trim() : "");
      return {
        productId: str("productId"),
        quantity: str("quantity"),
        unitCost: str("unitCost"),
        recommendedRetailPrice: str("recommendedRetailPrice"),
      };
    });
  } catch {
    return null;
  }
}

/**
 * Header + lines. `units` maps productId -> whether its unit allows decimals
 * (loaded from the DB by the caller for the submitted product ids).
 */
export function validatePurchase(
  formData: FormData,
  options: { today: string; allowsDecimal: (productId: string) => boolean | undefined },
): { ok: true; value: ValidPurchase } | { ok: false; errors: Errors } {
  const errors: Errors = {};
  const fail = (key: string, message: string) => {
    (errors[key] ??= []).push(message);
  };

  const supplierId = text(formData.get("supplierId"));
  if (!supplierId) fail("supplierId", "Choose a supplier.");
  else if (!UUID_RE.test(supplierId)) fail("supplierId", "Choose a valid supplier.");

  const purchaseDate = text(formData.get("purchaseDate"));
  if (!isCalendarDay(purchaseDate)) {
    fail("purchaseDate", "Enter a valid date.");
  } else if (purchaseDate > options.today) {
    fail("purchaseDate", "The purchase date can't be in the future.");
  } else if (purchaseDate < "2000-01-01") {
    fail("purchaseDate", "Enter a realistic date.");
  }

  const supplierInvoiceRef = text(formData.get("supplierInvoiceRef"));
  if (supplierInvoiceRef.length > 100) fail("supplierInvoiceRef", "Use 100 characters or fewer.");
  const notes = text(formData.get("notes"));
  if (notes.length > 2000) fail("notes", "Use 2,000 characters or fewer.");

  const lines = parseLines(text(formData.get("lines")) || "[]");
  const valid: ValidLine[] = [];
  let total = zero(2);
  if (!lines) {
    fail("lines", "The product lines couldn't be read. Reload the page and try again.");
  } else if (lines.length === 0) {
    fail("lines", "Add at least one product.");
  } else if (lines.length > MAX_LINES) {
    fail("lines", `A purchase can have at most ${MAX_LINES} lines.`);
  } else {
    const seen = new Set<string>();
    lines.forEach((line, index) => {
      const key = (field: string) => `lines.${index}.${field}`;
      if (!UUID_RE.test(line.productId)) {
        fail(key("productId"), "Choose a product.");
        return;
      }
      if (seen.has(line.productId)) fail(key("productId"), "This product is already on the purchase.");
      seen.add(line.productId);

      const allowsDecimal = options.allowsDecimal(line.productId);
      if (allowsDecimal === undefined) fail(key("productId"), "This product isn't available.");

      const quantity = parseFixed(line.quantity, 3, 11);
      if (!quantity) fail(key("quantity"), "Enter a quantity (up to 3 decimals).");
      else if (quantity.units === 0n) fail(key("quantity"), "Quantity must be more than 0.");
      else if (allowsDecimal === false && quantity.units % 1000n !== 0n) fail(key("quantity"), "This unit only allows whole numbers.");

      const unitCost = parseFixed(line.unitCost, 4, 10);
      if (!unitCost) fail(key("unitCost"), "Enter a buying price of 0 or more (up to 4 decimals).");

      const retail = retailPriceOf(line.recommendedRetailPrice, null);
      if (!retail.ok) fail(key("recommendedRetailPrice"), retail.error);

      if (quantity && quantity.units > 0n && unitCost && retail.ok) {
        const amount = lineTotal(quantity, unitCost);
        if (compare(amount, MAX_MONEY) > 0) {
          fail(key("quantity"), "This line total is too large.");
          return;
        }
        total = add(total, amount);
        valid.push({
          productId: line.productId,
          quantity: fmt(quantity),
          unitCost: fmt(unitCost),
          recommendedUnitPrice: "0.00",
          recommendedRetailPrice: retail.value,
          lineTotal: fmt(amount),
        });
      }
    });
    if (compare(total, MAX_MONEY) > 0) fail("lines", "The purchase total is too large.");
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return {
    ok: true,
    value: {
      supplierId,
      purchaseDate,
      supplierInvoiceRef: supplierInvoiceRef || null,
      notes: notes || null,
      lines: valid,
      total: fmt(total),
    },
  };
}

/**
 * The shop retail price suggested for a batch (purchase line or batch price
 * edit). Optional: empty means "not set" (null). When set: 0 or more, up to 2
 * decimals, and not below our selling price when one is set (the shop would
 * sell at a loss). Deliveries may still go below it, with a warning.
 */
export function retailPriceOf(raw: string, sellingPrice: string | null): { ok: true; value: string | null } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, value: null };
  const retail = parseFixed(trimmed, 2, 12);
  if (!retail) return { ok: false, error: "Enter a shop retail price of 0 or more (up to 2 decimals), or leave it empty." };
  const selling = sellingPrice ? parseFixed(sellingPrice, 2, 12) : null;
  if (selling && selling.units > 0n && compare(retail, selling) < 0) {
    return { ok: false, error: `The shop retail price can't be below your selling price (${fmt(selling)}).` };
  }
  return { ok: true, value: fmt(retail) };
}

/** The payment when placing the order (SRS 7.2 step 7), by payment choice (PAYMENT_KINDS). */
export function validatePayment(formData: FormData, total: string): { ok: true; value: ValidPayment } | { ok: false; errors: Errors } {
  const kind = text(formData.get("paymentKind"));
  // Already paid before recording in the ERP: no amount, method or reference is taken.
  if (kind === ALREADY_PAID) return { ok: true, value: { amount: "0.00", method: null, reference: null, alreadyPaid: true } };
  // Credit / Unpaid: no payment now (leftover amount fields are ignored).
  if (kind === "credit") return { ok: true, value: { amount: "0.00", method: null, reference: null, alreadyPaid: false } };
  const errors: Errors = {};
  const totalFixed = parseFixed(total, 2, 12)!;
  // Pay now: exactly the total, computed here (never typed).
  const raw = kind === "full" ? total : text(formData.get("amountPaid")) || "0";
  const amount = parseFixed(raw, 2, 12);
  if (!amount) errors.amountPaid = ["Enter an amount of 0 or more (up to 2 decimals)."];
  else if (compare(amount, totalFixed) > 0) errors.amountPaid = ["The amount paid can't be more than the purchase total."];
  else if (kind === "partial" && amount.units === 0n) errors.amountPaid = ["Enter the amount paid now (more than 0). If nothing is paid now, choose Credit / Unpaid."];
  else if (kind === "partial" && compare(amount, totalFixed) === 0) errors.amountPaid = ["That is the whole total: choose Pay now."];

  const methodRaw = text(formData.get("paymentMethod"));
  const method = (PAYMENT_METHODS as readonly string[]).includes(methodRaw) ? (methodRaw as PaymentMethodValue) : null;
  if (amount && amount.units > 0n && !method) errors.paymentMethod = ["Choose how it was paid."];

  const reference = text(formData.get("paymentReference"));
  if (reference.length > 100) errors.paymentReference = ["Use 100 characters or fewer."];

  if (Object.keys(errors).length > 0 || !amount) return { ok: false, errors };
  return { ok: true, value: { amount: fmt(amount), method: amount.units > 0n ? method : null, reference: reference || null, alreadyPaid: false } };
}
