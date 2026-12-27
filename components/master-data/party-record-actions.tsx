"use client";

import { RecordActions } from "@/components/master-data/record-actions";
import { deleteShop, setShopActive } from "@/lib/master-data/shop-actions";
import { deleteSupplier, setSupplierActive } from "@/lib/master-data/supplier-actions";

export function SupplierRecordActions({ id, name, isActive, inUse }: { id: string; name: string; isActive: boolean; inUse: boolean }) {
  return (
    <RecordActions
      noun="supplier"
      name={name}
      editHref={`/suppliers/${id}/edit`}
      isActive={isActive}
      inUse={inUse}
      inUseReason="Has purchase or balance history, so it can't be deleted. Deactivate it instead."
      deactivateEffect="It won't be offered for new purchases."
      onSetActive={(active) => setSupplierActive(id, active)}
      onDelete={() => deleteSupplier(id)}
    />
  );
}

export function ShopRecordActions({ id, name, isActive, inUse }: { id: string; name: string; isActive: boolean; inUse: boolean }) {
  return (
    <RecordActions
      noun="shop"
      name={name}
      editHref={`/shops/${id}/edit`}
      isActive={isActive}
      inUse={inUse}
      inUseReason="Has deliveries, payments or balance records, so it can't be deleted. Deactivate it instead."
      deactivateEffect="It won't be offered for new deliveries."
      onSetActive={(active) => setShopActive(id, active)}
      onDelete={() => deleteShop(id)}
    />
  );
}
