"use client";

import { RecordActions } from "@/components/master-data/record-actions";
import { deleteProduct, setProductActive } from "@/lib/master-data/product-actions";

export function ProductRecordActions({ id, name, isActive, inUse }: { id: string; name: string; isActive: boolean; inUse: boolean }) {
  return (
    <RecordActions
      noun="product"
      name={name}
      editHref={`/products/${id}/edit`}
      isActive={isActive}
      inUse={inUse}
      inUseReason="Used in purchases, stock or deliveries, so it can't be deleted. Deactivate it instead."
      deactivateEffect="It won't be offered for new purchases or deliveries."
      onSetActive={(active) => setProductActive(id, active)}
      onDelete={() => deleteProduct(id)}
    />
  );
}
