"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { type ActionResult, GENERIC_ERROR, isUniqueViolation } from "@/lib/action-result";
import { writeAuditLog } from "@/lib/audit";
import { verifySession } from "@/lib/auth/dal";
import { getRequestMeta } from "@/lib/auth/request-meta";
import { getBusinessContext } from "@/lib/business-context";
import { nextDocumentNumber } from "@/lib/document-numbers";
import { Prisma } from "@/lib/generated/prisma/client";
import { isUuid } from "@/lib/master-data/validation";
import { prisma } from "@/lib/prisma";
import { calendarDateIn, toDbDate } from "@/lib/time";
import { changeSupplierOpeningPaid, openingKey, parseSupplierItemKey, supplierOpeningItems } from "./opening";
import { FinanceRuleError, cashEntry, changePurchasePaid, lockSupplier, reverseCashEntry, supplierItems } from "./posting";
import type { FinanceFormState } from "./shop-actions";
import { MANUAL_CASH_LABEL, type PayableItem, SUGGESTED_EXPENSE_CATEGORIES, reasonOf, validateCashEntry, validateExpense, validatePayment } from "./validation";

const D = (value: string | number | Prisma.Decimal) => new Prisma.Decimal(value);

class FieldErrors extends Error {
  constructor(public errors: Record<string, string[]>) {
    super("validation");
  }
}

function revalidateFinance(extra: string[] = []) {
  revalidatePath("/(app)/payments", "layout");
  revalidatePath("/(app)/expenses", "layout");
  revalidatePath("/reports");
  revalidatePath("/dashboard");
  for (const path of extra) revalidatePath(path);
}

// ------------------------------------------------------ supplier payments ---

/**
 * Pays a supplier later (SRS 7.7), split across chosen purchases and the
 * supplier's opening balance (T124). In ONE transaction with the supplier
 * locked: validate each part against the item's payable, number it (SP),
 * save payment + allocations, update the items' paid amount and status, and
 * write one money-out cashbook entry. Purchases and GRNs never create
 * payments by themselves.
 */
export async function createSupplierPayment(_prev: FinanceFormState, formData: FormData): Promise<FinanceFormState> {
  const { user } = await verifySession();
  const requestId = String(formData.get("requestId") ?? "");
  if (isUuid(requestId)) {
    const existing = await prisma.supplierPayment.findUnique({ where: { requestId }, select: { id: true } });
    if (existing) redirect(`/payments/supplier-payments/${existing.id}`);
  }
  const supplierId = String(formData.get("supplierId") ?? "");
  if (!isUuid(supplierId)) return { fieldErrors: { supplierId: ["Choose the supplier."] } };

  let paymentId: string;
  try {
    const { timezone } = await getBusinessContext();
    const today = calendarDateIn(timezone);
    const meta = await getRequestMeta();
    paymentId = await prisma.$transaction(
      async (tx) => {
        const supplier = await lockSupplier(tx, supplierId);
        if (isUuid(requestId)) {
          const already = await tx.supplierPayment.findUnique({ where: { requestId }, select: { id: true } });
          if (already) return already.id;
        }
        const items = [
          ...(await supplierItems(tx, supplierId)).map((i) => ({ ...i, key: i.id })),
          ...(await supplierOpeningItems(tx, supplierId)).map((i) => ({ ...i, key: openingKey(i.id) })),
        ];
        const open = new Map<string, PayableItem>(
          items.filter((i) => D(i.outstanding).greaterThan(0)).map((i) => [i.key, { key: i.key, number: i.number, day: i.day, outstanding: i.outstanding }]),
        );
        // A supplier can be paid even if it's inactive now: the debt is real.
        const parsed = validatePayment(formData, { today, partyField: "supplierId", party: supplier ? { isActive: true } : null, items: open, itemNoun: "purchase" });
        if (!parsed.ok) throw new FieldErrors(parsed.errors);
        const p = parsed.value;
        const paymentNumber = await nextDocumentNumber(tx, "SUPPLIER_PAYMENT", today);
        const payment = await tx.supplierPayment.create({
          data: { paymentNumber, supplierId, paymentDate: toDbDate(p.date), amount: p.amount, method: p.method, reference: p.reference, notes: p.notes, requestId: p.requestId, createdById: user.id },
          select: { id: true },
        });
        for (const a of p.allocations) {
          const item = parseSupplierItemKey(a.key);
          if (item.kind === "opening") {
            await tx.supplierPaymentAllocation.create({ data: { supplierPaymentId: payment.id, openingBalanceId: item.id, amount: a.amount } });
            await changeSupplierOpeningPaid(tx, item.id, D(a.amount));
          } else {
            await tx.supplierPaymentAllocation.create({ data: { supplierPaymentId: payment.id, purchaseId: item.id, amount: a.amount } });
            await changePurchasePaid(tx, item.id, D(a.amount));
          }
        }
        await cashEntry(tx, {
          day: p.date,
          direction: "OUT",
          type: "SUPPLIER_PAYMENT",
          amount: p.amount,
          method: p.method,
          description: `${paymentNumber} to ${supplier!.name} (${p.allocations.map((a) => open.get(a.key)!.number).join(", ")})`,
          supplierPaymentId: payment.id,
          userId: user.id,
        });
        await writeAuditLog(
          {
            actorId: user.id,
            action: "payment.supplier.create",
            entityType: "supplier_payment",
            entityId: payment.id,
            after: { paymentNumber, supplier: supplier!.name, amount: p.amount, method: p.method, date: p.date, allocations: p.allocations.map((a) => ({ item: open.get(a.key)!.number, amount: a.amount })) },
            ...meta,
          },
          tx,
        );
        return payment.id;
      },
      { timeout: 30_000 },
    );
  } catch (error) {
    if (error instanceof FieldErrors) return { fieldErrors: error.errors };
    if (error instanceof FinanceRuleError) return { error: error.message };
    if (isUniqueViolation(error, "request_id")) {
      const existing = await prisma.supplierPayment.findUnique({ where: { requestId }, select: { id: true } });
      if (existing) redirect(`/payments/supplier-payments/${existing.id}`);
    }
    console.error("[payments] supplier payment failed", error);
    return { error: GENERIC_ERROR };
  }
  revalidateFinance(["/purchases", `/suppliers/${supplierId}`, "/suppliers"]);
  redirect(`/payments/supplier-payments/${paymentId}?notice=supplier-payment-recorded`);
}

export async function voidSupplierPayment(id: string, reasonInput: string): Promise<ActionResult> {
  const { user } = await verifySession();
  if (!isUuid(id)) return { ok: false, error: "Payment not found." };
  const reason = reasonOf(reasonInput);
  if (!reason) return { ok: false, error: "Enter a reason (3 to 500 characters)." };
  let supplierId: string;
  let number: string;
  let paidOpening = false;
  try {
    const { timezone } = await getBusinessContext();
    const today = calendarDateIn(timezone);
    const meta = await getRequestMeta();
    const head = await prisma.supplierPayment.findUnique({ where: { id }, select: { supplierId: true } });
    if (!head) return { ok: false, error: "Payment not found." };
    supplierId = head.supplierId;
    number = await prisma.$transaction(
      async (tx) => {
        await lockSupplier(tx, head.supplierId);
        const payment = await tx.supplierPayment.findUniqueOrThrow({
          where: { id },
          select: { paymentNumber: true, status: true, allocations: { select: { purchaseId: true, openingBalanceId: true, amount: true } }, cashbookEntry: { select: { id: true } } },
        });
        if (payment.status === "VOIDED") throw new FinanceRuleError("This payment has already been voided.");
        for (const a of payment.allocations) {
          if (a.openingBalanceId) await changeSupplierOpeningPaid(tx, a.openingBalanceId, a.amount.negated());
          else await changePurchasePaid(tx, a.purchaseId!, a.amount.negated());
        }
        await tx.supplierPayment.update({ where: { id }, data: { status: "VOIDED", voidedAt: new Date(), voidedById: user.id, voidReason: reason } });
        if (payment.cashbookEntry) await reverseCashEntry(tx, payment.cashbookEntry.id, { day: today, description: `Reversal of ${payment.paymentNumber}: ${reason}`, userId: user.id });
        await writeAuditLog({ actorId: user.id, action: "payment.supplier.void", entityType: "supplier_payment", entityId: id, reason, after: { status: "VOIDED" }, ...meta }, tx);
        paidOpening = payment.allocations.some((a) => a.openingBalanceId);
        return payment.paymentNumber;
      },
      { timeout: 30_000 },
    );
  } catch (error) {
    if (error instanceof FinanceRuleError) return { ok: false, error: error.message };
    console.error("[payments] void supplier payment failed", error);
    return { ok: false, error: GENERIC_ERROR };
  }
  revalidateFinance(["/purchases", `/suppliers/${supplierId}`, "/suppliers"]);
  return { ok: true, message: `${number} voided. ${paidOpening ? "What it paid is" : "The purchases it paid are"} payable again.` };
}

// ---------------------------------------------------------------- expenses ---

/** Records an operating expense (SRS 7.8) with exactly one money-out cashbook entry. */
export async function createExpense(_prev: FinanceFormState, formData: FormData): Promise<FinanceFormState> {
  const { user } = await verifySession();
  const requestId = String(formData.get("requestId") ?? "");
  if (isUuid(requestId)) {
    const existing = await prisma.expense.findUnique({ where: { requestId }, select: { id: true } });
    if (existing) redirect(`/expenses/${existing.id}`);
  }
  let expenseId: string;
  try {
    const { timezone } = await getBusinessContext();
    const today = calendarDateIn(timezone);
    const meta = await getRequestMeta();
    const categories = await prisma.expenseCategory.findMany({ where: { isActive: true }, select: { id: true } });
    const parsed = validateExpense(formData, { today, activeCategories: new Set(categories.map((c) => c.id)) });
    if (!parsed.ok) return { fieldErrors: parsed.errors };
    const e = parsed.value;
    expenseId = await prisma.$transaction(async (tx) => {
      const expenseNumber = await nextDocumentNumber(tx, "EXPENSE", today);
      const expense = await tx.expense.create({
        data: {
          expenseNumber,
          categoryId: e.categoryId,
          expenseDate: toDbDate(e.date),
          amount: e.amount,
          method: e.method,
          payee: e.payee,
          description: e.description,
          reference: e.reference,
          notes: e.notes,
          requestId: e.requestId,
          createdById: user.id,
        },
        select: { id: true, category: { select: { name: true } } },
      });
      await cashEntry(tx, {
        day: e.date,
        direction: "OUT",
        type: "EXPENSE",
        amount: e.amount,
        method: e.method,
        description: `${expenseNumber} ${expense.category.name}: ${e.description}`,
        expenseId: expense.id,
        userId: user.id,
      });
      await writeAuditLog({ actorId: user.id, action: "expense.create", entityType: "expense", entityId: expense.id, after: { expenseNumber, ...e, requestId: undefined }, ...meta }, tx);
      return expense.id;
    });
  } catch (error) {
    if (isUniqueViolation(error, "request_id")) {
      const existing = await prisma.expense.findUnique({ where: { requestId }, select: { id: true } });
      if (existing) redirect(`/expenses/${existing.id}`);
    }
    console.error("[expenses] create failed", error);
    return { error: GENERIC_ERROR };
  }
  revalidateFinance();
  redirect(`/expenses/${expenseId}?notice=expense-recorded`);
}

export async function voidExpense(id: string, reasonInput: string): Promise<ActionResult> {
  const { user } = await verifySession();
  if (!isUuid(id)) return { ok: false, error: "Expense not found." };
  const reason = reasonOf(reasonInput);
  if (!reason) return { ok: false, error: "Enter a reason (3 to 500 characters)." };
  let number: string;
  try {
    const { timezone } = await getBusinessContext();
    const today = calendarDateIn(timezone);
    const meta = await getRequestMeta();
    number = await prisma.$transaction(async (tx) => {
      const expense = await tx.expense.findUnique({ where: { id }, select: { expenseNumber: true, status: true, cashbookEntry: { select: { id: true } } } });
      if (!expense) throw new FinanceRuleError("Expense not found.");
      if (expense.status === "VOIDED") throw new FinanceRuleError("This expense has already been voided.");
      const updated = await tx.expense.updateMany({ where: { id, status: "POSTED" }, data: { status: "VOIDED", voidedAt: new Date(), voidedById: user.id, voidReason: reason } });
      if (updated.count === 0) throw new FinanceRuleError("This expense has already been voided.");
      if (expense.cashbookEntry) await reverseCashEntry(tx, expense.cashbookEntry.id, { day: today, description: `Reversal of ${expense.expenseNumber}: ${reason}`, userId: user.id });
      await writeAuditLog({ actorId: user.id, action: "expense.void", entityType: "expense", entityId: id, reason, after: { status: "VOIDED" }, ...meta }, tx);
      return expense.expenseNumber;
    });
  } catch (error) {
    if (error instanceof FinanceRuleError) return { ok: false, error: error.message };
    console.error("[expenses] void failed", error);
    return { ok: false, error: GENERIC_ERROR };
  }
  revalidateFinance();
  return { ok: true, message: `${number} voided and reversed in the cashbook.` };
}

export async function saveExpenseCategory(id: string | null, name: string, isActive: boolean): Promise<ActionResult> {
  const { user } = await verifySession();
  const clean = String(name ?? "").normalize("NFC").trim().replace(/\s+/g, " ");
  if (clean.length < 2 || clean.length > 60) return { ok: false, error: "Use a name of 2 to 60 characters." };
  try {
    const meta = await getRequestMeta();
    await prisma.$transaction(async (tx) => {
      const saved =
        id && isUuid(id)
          ? await tx.expenseCategory.update({ where: { id }, data: { name: clean, isActive: Boolean(isActive) }, select: { id: true } })
          : await tx.expenseCategory.create({ data: { name: clean, isActive: true }, select: { id: true } });
      await writeAuditLog({ actorId: user.id, action: id ? "expense_category.update" : "expense_category.create", entityType: "expense_category", entityId: saved.id, after: { name: clean, isActive }, ...meta }, tx);
    });
  } catch (error) {
    if (isUniqueViolation(error)) return { ok: false, error: "A category with this name already exists." };
    console.error("[expenses] category save failed", error);
    return { ok: false, error: GENERIC_ERROR };
  }
  revalidateFinance();
  return { ok: true, message: id ? "Category saved." : `Category “${clean}” added.` };
}

/** Adds the suggested categories that don't exist yet (owner action, never automatic). */
export async function addSuggestedExpenseCategories(): Promise<ActionResult> {
  const { user } = await verifySession();
  const meta = await getRequestMeta();
  const result = await prisma.expenseCategory.createMany({ data: SUGGESTED_EXPENSE_CATEGORIES.map((name) => ({ name })), skipDuplicates: true });
  await writeAuditLog({ actorId: user.id, action: "expense_category.suggested", entityType: "expense_category", entityId: "suggested", after: { added: result.count }, ...meta });
  revalidateFinance();
  return { ok: true, message: result.count === 0 ? "All suggested categories already exist." : `${result.count} categories added.` };
}

// ---------------------------------------------------------------- cashbook ---

/** Manual cashbook entry: opening balance, owner contribution or owner drawing. */
export async function createCashbookEntry(_prev: FinanceFormState, formData: FormData): Promise<FinanceFormState> {
  const { user } = await verifySession();
  const { timezone } = await getBusinessContext();
  const parsed = validateCashEntry(formData, { today: calendarDateIn(timezone) });
  if (!parsed.ok) return { fieldErrors: parsed.errors };
  const e = parsed.value;
  if (await prisma.cashbookEntry.findUnique({ where: { requestId: e.requestId }, select: { id: true } })) redirect("/payments/cashbook");
  try {
    const meta = await getRequestMeta();
    await prisma.$transaction(async (tx) => {
      const entry = await cashEntry(tx, {
        day: e.date,
        direction: e.type === "OWNER_DRAWING" ? "OUT" : "IN",
        type: e.type,
        amount: e.amount,
        method: e.method,
        description: e.description,
        requestId: e.requestId,
        userId: user.id,
      });
      await writeAuditLog({ actorId: user.id, action: "cashbook.manual", entityType: "cashbook_entry", entityId: entry.id, after: { type: MANUAL_CASH_LABEL[e.type], amount: e.amount, date: e.date }, ...meta }, tx);
    });
  } catch (error) {
    if (!isUniqueViolation(error, "request_id")) {
      console.error("[cashbook] manual entry failed", error);
      return { error: GENERIC_ERROR };
    }
  }
  revalidateFinance();
  redirect("/payments/cashbook?notice=cash-entry-recorded");
}

/** Reverses a MANUAL cashbook entry; linked entries are reversed through their payment or expense. */
export async function reverseManualCashEntry(id: string, reasonInput: string): Promise<ActionResult> {
  const { user } = await verifySession();
  if (!isUuid(id)) return { ok: false, error: "Entry not found." };
  const reason = reasonOf(reasonInput);
  if (!reason) return { ok: false, error: "Enter a reason (3 to 500 characters)." };
  try {
    const { timezone } = await getBusinessContext();
    const meta = await getRequestMeta();
    await prisma.$transaction(async (tx) => {
      const entry = await tx.cashbookEntry.findUnique({ where: { id }, select: { entryType: true } });
      if (!entry) throw new FinanceRuleError("Entry not found.");
      if (!["OPENING_BALANCE", "OWNER_CONTRIBUTION", "OWNER_DRAWING"].includes(entry.entryType)) {
        throw new FinanceRuleError("Only manual entries can be reversed here. Void the payment or expense instead.");
      }
      const reversal = await reverseCashEntry(tx, id, { day: calendarDateIn(timezone), description: `Reversal: ${reason}`, userId: user.id });
      await writeAuditLog({ actorId: user.id, action: "cashbook.reverse", entityType: "cashbook_entry", entityId: reversal.id, reason, after: { reverses: id }, ...meta }, tx);
    });
  } catch (error) {
    if (error instanceof FinanceRuleError) return { ok: false, error: error.message };
    if (isUniqueViolation(error, "reversal_of_id")) return { ok: false, error: "This entry has already been reversed." };
    console.error("[cashbook] reversal failed", error);
    return { ok: false, error: GENERIC_ERROR };
  }
  revalidateFinance();
  return { ok: true, message: "Entry reversed." };
}
