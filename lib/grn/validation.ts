import { add, compare, lineTotal, parseFixed, subtract, toPlainString, zero, type Fixed } from "@/lib/fixed-decimal";
import { LATEST_DAY, REALISTIC_DAY_TEXT } from "@/lib/time";

/**
 * Server-side validation of a GRN submission against the purchase lines as
 * they are INSIDE the receiving transaction (after row locks), so concurrent
 * GRNs can't both receive the same outstanding quantity.
 *
 * Per line:   received = accepted + damaged + rejected
 *             short    = outstanding (expected) - received
 * Only accepted quantity becomes stock. Damaged/rejected goods never do.
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type ReceivableLine = {
  id: string;
  quantity: string; // ordered
  receivedQuantity: string;
  closedQuantity: string;
  unitCost: string; // 4 dp
  allowsDecimal: boolean;
};

export type GrnLineInput = {
  purchaseLineId: string;
  received: string;
  damaged: string;
  rejected: string;
  closeLine: boolean;
  note: string;
};

export type ValidGrnLine = {
  purchaseLineId: string;
  expected: string;
  received: string;
  accepted: string;
  damaged: string;
  rejected: string;
  short: string;
  closesLine: boolean;
  unitCost: string;
  acceptedValue: string;
  rejectedValue: string; // damaged + rejected, at cost
  closedValue: string; // closed shortfall, at cost
  note: string | null;
};

export type ValidGrn = {
  requestId: string;
  receivedAt: Date;
  deliveryReference: string | null;
  notes: string | null;
  adjustPayable: boolean;
  lines: ValidGrnLine[];
};

type Errors = Record<string, string[]>;

const text = (value: unknown) => (typeof value === "string" ? value.normalize("NFC").trim() : "");
const q3 = (value: string) => parseFixed(value || "0", 3, 11);
const s3 = (value: Fixed) => toPlainString(value);

/** Outstanding quantity of a purchase line (ordered - received - closed). */
export function outstandingOf(line: Pick<ReceivableLine, "quantity" | "receivedQuantity" | "closedQuantity">): Fixed {
  return subtract(subtract(parseFixed(line.quantity, 3, 11)!, parseFixed(line.receivedQuantity, 3, 11)!), parseFixed(line.closedQuantity, 3, 11)!);
}

export function parseGrnLines(raw: string): GrnLineInput[] | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    return parsed.map((item) => {
      const l = (item ?? {}) as Record<string, unknown>;
      return {
        purchaseLineId: text(l.purchaseLineId),
        received: text(l.received),
        damaged: text(l.damaged),
        rejected: text(l.rejected),
        closeLine: l.closeLine === true,
        note: text(l.note),
      };
    });
  } catch {
    return null;
  }
}

export function validateGrn(
  formData: FormData,
  context: {
    lines: ReceivableLine[];
    /** Parsed `receivedAt` (business-zone wall clock -> UTC), or null if malformed. */
    receivedAt: Date | null;
    now: Date;
    purchaseDay: Date; // the purchase date (UTC midnight)
  },
): { ok: true; value: ValidGrn } | { ok: false; errors: Errors } {
  const errors: Errors = {};
  const fail = (key: string, message: string) => {
    (errors[key] ??= []).push(message);
  };

  const requestId = text(formData.get("requestId"));
  if (!UUID_RE.test(requestId)) fail("form", "This form has expired. Reload the page and try again.");

  const { receivedAt } = context;
  if (!receivedAt) fail("receivedAt", "Enter the date and time the goods arrived.");
  // T133: a future date and time is allowed; goods still can't be received before the purchase.
  else if (receivedAt.getTime() > Date.parse(`${LATEST_DAY}T23:59:59Z`)) fail("receivedAt", REALISTIC_DAY_TEXT);
  else if (receivedAt.getTime() < context.purchaseDay.getTime() - 24 * 60 * 60_000) fail("receivedAt", "Goods can't be received before the purchase date.");

  const deliveryReference = text(formData.get("deliveryReference"));
  if (deliveryReference.length > 100) fail("deliveryReference", "Use 100 characters or fewer.");
  const notes = text(formData.get("notes"));
  if (notes.length > 2000) fail("notes", "Use 2,000 characters or fewer.");
  const adjustPayable = formData.get("adjustPayable") === "on";

  const inputs = parseGrnLines(text(formData.get("lines")) || "[]");
  const byId = new Map(context.lines.map((line) => [line.id, line]));
  const valid: ValidGrnLine[] = [];

  if (!inputs) {
    fail("lines", "The quantities couldn't be read. Reload the page and try again.");
  } else {
    const seen = new Set<string>();
    inputs.forEach((input, index) => {
      const key = (field: string) => `lines.${index}.${field}`;
      const line = byId.get(input.purchaseLineId);
      if (!line) {
        fail(key("received"), "This product isn't on the purchase.");
        return;
      }
      if (seen.has(line.id)) {
        fail(key("received"), "This product appears twice.");
        return;
      }
      seen.add(line.id);

      const received = q3(input.received);
      const damaged = q3(input.damaged);
      const rejected = q3(input.rejected);
      if (!received) fail(key("received"), "Enter a quantity of 0 or more (up to 3 decimals).");
      if (!damaged) fail(key("damaged"), "Enter a quantity of 0 or more (up to 3 decimals).");
      if (!rejected) fail(key("rejected"), "Enter a quantity of 0 or more (up to 3 decimals).");
      if (!received || !damaged || !rejected) return;

      const whole = (value: Fixed) => value.units % 1000n === 0n;
      if (!line.allowsDecimal) {
        if (!whole(received)) fail(key("received"), "This unit only allows whole numbers.");
        if (!whole(damaged)) fail(key("damaged"), "This unit only allows whole numbers.");
        if (!whole(rejected)) fail(key("rejected"), "This unit only allows whole numbers.");
      }

      const expected = outstandingOf(line);
      const nothing = received.units === 0n && damaged.units === 0n && rejected.units === 0n;
      if (nothing && !input.closeLine) return; // not part of this delivery

      if (expected.units <= 0n) {
        fail(key("received"), "Everything ordered for this product has already been received.");
        return;
      }
      if (compare(received, expected) > 0) {
        fail(key("received"), `Only ${s3(expected).replace(/\.?0+$/, "")} left to receive.`);
        return;
      }
      const notAccepted = add(damaged, rejected);
      if (compare(notAccepted, received) > 0) {
        fail(key("damaged"), "Damaged + rejected can't be more than the quantity received.");
        return;
      }
      const short = subtract(expected, received);
      if (input.closeLine && short.units === 0n) {
        fail(key("closeLine"), "Nothing is missing on this line, so there's nothing to close.");
        return;
      }
      if (input.note.length > 500) {
        fail(key("note"), "Use 500 characters or fewer.");
        return;
      }

      const unitCost = parseFixed(line.unitCost, 4, 10)!;
      const accepted = subtract(received, notAccepted);
      valid.push({
        purchaseLineId: line.id,
        expected: s3(expected),
        received: s3(received),
        accepted: s3(accepted),
        damaged: s3(damaged),
        rejected: s3(rejected),
        short: s3(short),
        closesLine: input.closeLine,
        unitCost: toPlainString(unitCost),
        acceptedValue: toPlainString(lineTotal(accepted, unitCost)),
        rejectedValue: toPlainString(lineTotal(notAccepted, unitCost)),
        closedValue: toPlainString(input.closeLine ? lineTotal(short, unitCost) : zero(2)),
        note: input.note || null,
      });
    });
    if (valid.length === 0 && Object.keys(errors).length === 0) {
      fail("lines", "Enter a received quantity for at least one product (or close a line that won't be delivered).");
    }
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return {
    ok: true,
    value: { requestId, receivedAt: receivedAt!, deliveryReference: deliveryReference || null, notes: notes || null, adjustPayable, lines: valid },
  };
}
