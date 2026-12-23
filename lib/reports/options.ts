import "server-only";

import { verifySession } from "@/lib/auth/dal";
import { prisma } from "@/lib/prisma";
import type { FilterKey } from "./catalog";
import type { EntityOptions } from "./filter-fields";

const inactive = (name: string, isActive: boolean) => (isActive ? name : `${name} (inactive)`);

/** Shops, suppliers, products and categories for the filters a report declares (others stay empty). */
export async function getEntityOptions(filters: FilterKey[], category: string): Promise<EntityOptions> {
  await verifySession();
  const has = (k: FilterKey) => filters.includes(k);
  const [shops, suppliers, products, categories, expenseCategories] = await Promise.all([
    has("shop") ? prisma.shop.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true, isActive: true }, take: 1000 }) : [],
    has("supplier") ? prisma.supplier.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true, isActive: true }, take: 1000 }) : [],
    has("product") ? prisma.product.findMany({ orderBy: { nameEn: "asc" }, select: { id: true, nameEn: true, sku: true, isActive: true }, take: 2000 }) : [],
    has("category") && category !== "expenses" ? prisma.category.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true, isActive: true } }) : [],
    has("category") && category === "expenses" ? prisma.expenseCategory.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true, isActive: true } }) : [],
  ]);
  return {
    shops: shops.map((s) => ({ value: s.id, label: inactive(s.name, s.isActive) })),
    suppliers: suppliers.map((s) => ({ value: s.id, label: inactive(s.name, s.isActive) })),
    products: products.map((p) => ({ value: p.id, label: inactive(p.sku ? `${p.nameEn} (${p.sku})` : p.nameEn, p.isActive) })),
    categories: categories.map((c) => ({ value: c.id, label: inactive(c.name, c.isActive) })),
    expenseCategories: expenseCategories.map((c) => ({ value: c.id, label: inactive(c.name, c.isActive) })),
  };
}
