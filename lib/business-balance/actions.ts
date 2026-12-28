"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { type ActionResult, type FormState, GENERIC_ERROR, isUniqueViolation } from "@/lib/action-result";
import { writeAuditLog } from "@/lib/audit";
import { verifySession } from "@/lib/auth/dal";
import { getRequestMeta } from "@/lib/auth/request-meta";
import { getBusinessContext } from "@/lib/business-context";
import { nextDocumentNumber } from "@/lib/document-numbers";
import type { Prisma } from "@/lib/generated/prisma/client";
import { isUuid } from "@/lib/master-data/validation";
import { prisma } from "@/lib/prisma";
import { calendarDateIn, toDbDate } from "@/lib/time";
import { DIRECTION_LABEL, SOURCE_LABEL } from "./rules";
import { reversalReason, validateBalanceEntry } from "./validation";

/**
 * Business balance entries (T129). Only these manual entries change the
 * business balance; nothing here writes to the cashbook, sales or payments.
 * One transaction each, under one advisory lock (so two openings can't be
 * set at once), with the form's request id (a resubmission records nothing
 * twice) and an audit log row.
 */

export type BalanceFormState = FormState;

const PAGE = "/payments/business-balance";

class RuleError extends Error {}

type Tx = Prisma.TransactionClient;

/** Serialises business balance changes (opening uniqueness, reversal once). */
async function lockLedger(tx: Tx) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('business_balance_entries'))`;
}

async function openingInForce(tx: Tx) {
  return tx.businessBalanceEntry.findFirst({
    where: { source: "OPENING", reversalOfId: null, reversedBy: { is: null } },
    select: { entryNumber: true },
  });
}

function revalidateBalance() {
  revalidatePath(PAGE);
  revalidatePath("/dashboard");
}

/** "Add balance entry" (Add / Deduct, Cash / Sales revenue) and "Set opening balance" (kind=opening). */
export async function createBusinessBalanceEntry(_prev: BalanceFormState, formData: FormData): Promise<BalanceFormState> {
  const { user } = await verifySession();
  const { timezone } = await getBusinessContext();
  const opening = formData.get("kind") === "opening";
  const parsed = validateBalanceEntry(formData, { today: calendarDateIn(timezone), opening });
  if (!parsed.ok) return { fieldErrors: parsed.errors };
  const e = parsed.value;
  const notice = opening ? "balance-opening-set" : "balance-entry-recorded";
  if (await prisma.businessBalanceEntry.findUnique({ where: { requestId: e.requestId }, select: { id: true } })) redirect(`${PAGE}?notice=${notice}`);

  try {
    const meta = await getRequestMeta();
    await prisma.$transaction(async (tx) => {
      await lockLedger(tx);
      if (opening) {
        const existing = await openingInForce(tx);
        if (existing) throw new RuleError(`An opening business balance is already set (${existing.entryNumber}). Reverse it first to set a different one.`);
      }
      const entryNumber = await nextDocumentNumber(tx, "BUSINESS_BALANCE_ENTRY", e.date);
      const entry = await tx.businessBalanceEntry.create({
        data: {
          entryNumber,
          entryDate: toDbDate(e.date),
          direction: e.direction,
          source: e.source,
          amount: e.amount,
          description: e.description,
          reference: e.reference,
          notes: e.notes,
          requestId: e.requestId,
          createdById: user.id,
        },
        select: { id: true },
      });
      await writeAuditLog(
        {
          actorId: user.id,
          action: opening ? "business_balance.opening" : "business_balance.entry",
          entityType: "business_balance_entry",
          entityId: entry.id,
          after: { number: entryNumber, date: e.date, type: DIRECTION_LABEL[e.direction], source: SOURCE_LABEL[e.source], amount: e.amount, description: e.description, reference: e.reference },
          ...meta,
        },
        tx,
      );
    });
  } catch (error) {
    if (error instanceof RuleError) return { error: error.message };
    if (!isUniqueViolation(error, "request_id")) {
      console.error("[business-balance] entry failed", error);
      return { error: GENERIC_ERROR };
    }
  }
  revalidateBalance();
  redirect(`${PAGE}?notice=${notice}`);
}

/** Reverses a manual entry once with a new, opposite entry (never an edit). */
export async function reverseBusinessBalanceEntry(id: string, reasonInput: string): Promise<ActionResult> {
  const { user } = await verifySession();
  if (!isUuid(id)) return { ok: false, error: "Entry not found." };
  const reason = reversalReason(reasonInput);
  if (!reason) return { ok: false, error: "Enter a reason (3 to 500 characters)." };
  try {
    const { timezone } = await getBusinessContext();
    const today = calendarDateIn(timezone);
    const meta = await getRequestMeta();
    const number = await prisma.$transaction(async (tx) => {
      await lockLedger(tx);
      const entry = await tx.businessBalanceEntry.findUnique({
        where: { id },
        select: { id: true, entryNumber: true, direction: true, source: true, amount: true, reversalOfId: true, reversedBy: { select: { id: true } } },
      });
      if (!entry) throw new RuleError("Entry not found.");
      if (entry.reversalOfId) throw new RuleError("A reversal can't be reversed. Add a new entry instead.");
      if (entry.reversedBy) throw new RuleError("This entry has already been reversed.");
      const entryNumber = await nextDocumentNumber(tx, "BUSINESS_BALANCE_ENTRY", today);
      const reversal = await tx.businessBalanceEntry.create({
        data: {
          entryNumber,
          entryDate: toDbDate(today),
          direction: entry.direction === "ADD" ? "DEDUCT" : "ADD",
          source: entry.source,
          amount: entry.amount,
          description: reason,
          reversalOfId: entry.id,
          createdById: user.id,
        },
        select: { id: true },
      });
      await writeAuditLog(
        {
          actorId: user.id,
          action: "business_balance.reverse",
          entityType: "business_balance_entry",
          entityId: reversal.id,
          reason,
          after: { number: entryNumber, reverses: entry.entryNumber, source: SOURCE_LABEL[entry.source], amount: entry.amount.toFixed(2) },
          ...meta,
        },
        tx,
      );
      return entryNumber;
    });
    revalidateBalance();
    return { ok: true, message: `Entry reversed (${number}).` };
  } catch (error) {
    if (error instanceof RuleError) return { ok: false, error: error.message };
    if (isUniqueViolation(error, "reversal_of_id")) return { ok: false, error: "This entry has already been reversed." };
    console.error("[business-balance] reversal failed", error);
    return { ok: false, error: GENERIC_ERROR };
  }
}
