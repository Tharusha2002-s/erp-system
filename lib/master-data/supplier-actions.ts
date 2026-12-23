"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { type ActionResult, type FormState, GENERIC_ERROR, isForeignKeyViolation, isNotFound } from "@/lib/action-result";
import { writeAuditLog } from "@/lib/audit";
import { verifySession } from "@/lib/auth/dal";
import { getRequestMeta } from "@/lib/auth/request-meta";
import { prisma } from "@/lib/prisma";
import { diffRecords } from "./audit-diff";
import { type SupplierInput, fieldErrorsOf, isUuid, supplierSchema } from "./validation";

export type SupplierFormState = FormState<keyof SupplierInput>;

function revalidateSuppliers(id?: string) {
  revalidatePath("/suppliers");
  if (id) revalidatePath(`/suppliers/${id}`);
  revalidatePath("/dashboard");
}

export async function createSupplier(_prev: SupplierFormState, formData: FormData): Promise<SupplierFormState> {
  const { user } = await verifySession();
  const parsed = supplierSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsOf(parsed.error) };

  let id: string;
  try {
    const meta = await getRequestMeta();
    id = await prisma.$transaction(async (tx) => {
      const created = await tx.supplier.create({ data: parsed.data, select: { id: true } });
      await writeAuditLog(
        { actorId: user.id, action: "supplier.create", entityType: "supplier", entityId: created.id, after: parsed.data, ...meta },
        tx,
      );
      return created.id;
    });
  } catch (error) {
    console.error("[suppliers] create failed", error);
    return { error: GENERIC_ERROR };
  }
  revalidateSuppliers(id);
  redirect(`/suppliers/${id}?notice=supplier-created`);
}

export async function updateSupplier(id: string, _prev: SupplierFormState, formData: FormData): Promise<SupplierFormState> {
  const { user } = await verifySession();
  if (!isUuid(id)) return { error: "Supplier not found." };
  const parsed = supplierSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsOf(parsed.error) };

  try {
    const meta = await getRequestMeta();
    const done = await prisma.$transaction(async (tx) => {
      const existing = await tx.supplier.findUnique({ where: { id } });
      if (!existing) return false;
      await tx.supplier.update({ where: { id }, data: parsed.data });
      const diff = diffRecords(existing, parsed.data);
      if (diff.changed) {
        await writeAuditLog(
          { actorId: user.id, action: "supplier.update", entityType: "supplier", entityId: id, before: diff.before as never, after: diff.after as never, ...meta },
          tx,
        );
      }
      return true;
    });
    if (!done) return { error: "This supplier no longer exists." };
  } catch (error) {
    console.error("[suppliers] update failed", error);
    return { error: GENERIC_ERROR };
  }
  revalidateSuppliers(id);
  redirect(`/suppliers/${id}?notice=supplier-updated`);
}

export async function setSupplierActive(id: string, isActive: boolean): Promise<ActionResult> {
  const { user } = await verifySession();
  if (!isUuid(id)) return { ok: false, error: "Supplier not found." };
  try {
    const meta = await getRequestMeta();
    await prisma.$transaction(async (tx) => {
      await tx.supplier.update({ where: { id }, data: { isActive } });
      await writeAuditLog(
        { actorId: user.id, action: isActive ? "supplier.activate" : "supplier.deactivate", entityType: "supplier", entityId: id, after: { isActive }, ...meta },
        tx,
      );
    });
  } catch (error) {
    if (isNotFound(error)) return { ok: false, error: "This supplier no longer exists." };
    console.error("[suppliers] status change failed", error);
    return { ok: false, error: GENERIC_ERROR };
  }
  revalidateSuppliers(id);
  return { ok: true, message: isActive ? "Supplier activated." : "Supplier deactivated." };
}

/** FR-SUP-04: never hard-delete a supplier linked to transactions. */
export async function deleteSupplier(id: string): Promise<ActionResult> {
  const { user } = await verifySession();
  if (!isUuid(id)) return { ok: false, error: "Supplier not found." };
  const IN_USE = "This supplier has purchase history, so it can't be deleted. Deactivate it instead.";
  try {
    const supplier = await prisma.supplier.findUnique({
      where: { id },
      select: { name: true, _count: { select: { purchases: true, grns: true, supplierPayments: true, stockBatches: true } } },
    });
    if (!supplier) return { ok: false, error: "This supplier no longer exists." };
    if (Object.values(supplier._count).some((count) => count > 0)) return { ok: false, error: IN_USE };
    const meta = await getRequestMeta();
    await prisma.$transaction(async (tx) => {
      await tx.supplier.delete({ where: { id } });
      await writeAuditLog(
        { actorId: user.id, action: "supplier.delete", entityType: "supplier", entityId: id, before: { name: supplier.name }, ...meta },
        tx,
      );
    });
  } catch (error) {
    if (isForeignKeyViolation(error)) return { ok: false, error: IN_USE };
    console.error("[suppliers] delete failed", error);
    return { ok: false, error: GENERIC_ERROR };
  }
  revalidateSuppliers();
  redirect("/suppliers?notice=supplier-deleted");
}
