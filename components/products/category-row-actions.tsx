"use client";

import { CirclePause, CirclePlay, Pencil, Trash2 } from "lucide-react";
import { ConfirmAction } from "@/components/feedback/confirm-action";
import { Button } from "@/components/ui/button";
import { deleteCategory, setCategoryActive } from "@/lib/master-data/category-actions";
import { CategoryDialog } from "./category-dialog";

export function CategoryRowActions({ category }: { category: { id: string; name: string; isActive: boolean; productCount: number } }) {
  const { id, name, isActive, productCount } = category;
  return (
    <div className="flex justify-end gap-1">
      <CategoryDialog
        category={category}
        trigger={
          <Button variant="ghost" size="icon" aria-label={`Edit ${name}`}>
            <Pencil />
          </Button>
        }
      />
      <ConfirmAction
        trigger={
          <Button variant="ghost" size="icon" aria-label={isActive ? `Deactivate ${name}` : `Activate ${name}`}>
            {isActive ? <CirclePause /> : <CirclePlay />}
          </Button>
        }
        title={isActive ? "Deactivate this category?" : "Activate this category?"}
        description={
          isActive ? (
            <>
              <strong>{name}</strong> will be hidden from product forms. Its {productCount} product{productCount === 1 ? "" : "s"} keep it until changed.
            </>
          ) : (
            <>
              <strong>{name}</strong> will be available in product forms again.
            </>
          )
        }
        confirmLabel={isActive ? "Deactivate" : "Activate"}
        action={() => setCategoryActive(id, !isActive)}
      />
      {productCount > 0 ? (
        <Button variant="ghost" size="icon" disabled aria-label={`Delete ${name} (not possible: used by products)`} title="Used by products: deactivate instead">
          <Trash2 />
        </Button>
      ) : (
        <ConfirmAction
          destructive
          trigger={
            <Button variant="ghost" size="icon" aria-label={`Delete ${name}`} className="text-destructive hover:text-destructive">
              <Trash2 />
            </Button>
          }
          title="Delete this category?"
          description={
            <>
              <strong>{name}</strong> isn&apos;t used by any product and will be permanently deleted.
            </>
          }
          confirmLabel="Delete"
          action={() => deleteCategory(id)}
        />
      )}
    </div>
  );
}
