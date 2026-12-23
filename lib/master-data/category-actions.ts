"use server";

import { revalidatePath } from "next/cache";
import {
  type ActionResult,
  type FormState,
  GENERIC_ERROR,
  isForeignKeyViolation,
  isNotFound,
  isUniqueViolation,
} from "@/lib/action-result";
import { writeAuditLog } from "@/lib/audit";
import { verifySession } from "@/lib/auth/dal";
import { getRequestMeta } from "@/lib/auth/request-meta";
import { prisma } from "@/lib/prisma";
import { categorySchema, fieldErrorsOf, isUuid } from "./validation";

export type CategoryFormState = FormState<"name" | "isActive">;

function revalidateCategories() {
  revalidatePath("/products/categories");
  revalidatePath("/products");
}

const DUPLICATE = { fieldErrors: { name: ["A category with this name already exists."] } };

/** Case-insensitive name clash ("Personal care" = "Personal Care"). */
async function nameTaken(name: string, exceptId?: string): Promise<boolean> {
  const clash = await prisma.category.findFirst({
    where: { name: { equals: name, mode: "insensitive" }, ...(exceptId ? { NOT: { id: exceptId } } : {}) },
    select: { id: true },
  });
  return Boolean(clash);
}

/** Creates (no id) or updates (id) a category. Used by the category dialog. */
export async function saveCategory(id: string | null, _prev: CategoryFormState, formData: FormData): Promise<CategoryFormState> {
  const { user } = await verifySession();
  if (id !== null && !isUuid(id)) return { error: "Category not found." };
  const parsed = categorySchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsOf(parsed.error) };
  const { name, isActive } = parsed.data;

  try {
    if (await nameTaken(name, id ?? undefined)) return DUPLICATE;
    const meta = await getRequestMeta();
    await prisma.$transaction(async (tx) => {
      if (id) {
        const before = await tx.category.findUniqueOrThrow({ where: { id }, select: { name: true, isActive: true } });
        await tx.category.update({ where: { id }, data: { name, isActive } });
        await writeAuditLog(
          { actorId: user.id, action: "category.update", entityType: "category", entityId: id, before, after: { name, isActive }, ...meta },
          tx,
        );
      } else {
        const created = await tx.category.create({ data: { name, isActive }, select: { id: true } });
        await writeAuditLog(
          { actorId: user.id, action: "category.create", entityType: "category", entityId: created.id, after: { name, isActive }, ...meta },
          tx,
        );
      }
    });
  } catch (error) {
    if (isUniqueViolation(error, "name")) return DUPLICATE;
    if (isNotFound(error)) return { error: "This category no longer exists." };
    console.error("[categories] save failed", error);
    return { error: GENERIC_ERROR };
  }

  revalidateCategories();
  return { ok: true, message: id ? "Category updated." : "Category created." };
}

export async function setCategoryActive(id: string, isActive: boolean): Promise<ActionResult> {
  const { user } = await verifySession();
  if (!isUuid(id)) return { ok: false, error: "Category not found." };
  try {
    const meta = await getRequestMeta();
    await prisma.$transaction(async (tx) => {
      await tx.category.update({ where: { id }, data: { isActive } });
      await writeAuditLog(
        { actorId: user.id, action: isActive ? "category.activate" : "category.deactivate", entityType: "category", entityId: id, after: { isActive }, ...meta },
        tx,
      );
    });
  } catch (error) {
    if (isNotFound(error)) return { ok: false, error: "This category no longer exists." };
    console.error("[categories] status change failed", error);
    return { ok: false, error: GENERIC_ERROR };
  }
  revalidateCategories();
  return { ok: true, message: isActive ? "Category activated." : "Category deactivated. It's hidden from new product forms." };
}

/** Delete only categories that no product uses. */
export async function deleteCategory(id: string): Promise<ActionResult> {
  const { user } = await verifySession();
  if (!isUuid(id)) return { ok: false, error: "Category not found." };
  const IN_USE = "This category is used by products, so it can't be deleted. Deactivate it instead.";
  try {
    const category = await prisma.category.findUnique({
      where: { id },
      select: { name: true, _count: { select: { products: true } } },
    });
    if (!category) return { ok: false, error: "This category no longer exists." };
    if (category._count.products > 0) return { ok: false, error: IN_USE };
    const meta = await getRequestMeta();
    await prisma.$transaction(async (tx) => {
      await tx.category.delete({ where: { id } });
      await writeAuditLog(
        { actorId: user.id, action: "category.delete", entityType: "category", entityId: id, before: { name: category.name }, ...meta },
        tx,
      );
    });
  } catch (error) {
    if (isForeignKeyViolation(error)) return { ok: false, error: IN_USE };
    console.error("[categories] delete failed", error);
    return { ok: false, error: GENERIC_ERROR };
  }
  revalidateCategories();
  return { ok: true, message: "Category deleted." };
}
