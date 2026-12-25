-- Shop retail price entered on the purchase line and kept with its stock batch,
-- so deliveries fill it in automatically (owner request, December 2026).
--
-- Additive only: two NULLABLE columns, no existing row is changed. Batches and
-- purchase lines saved before this migration keep NULL (no invented prices);
-- the delivery form then falls back to the retail price of the product's last
-- delivery, or leaves it for the owner to type. Delivery lines already keep
-- their own price snapshots, so invoices are never affected.

ALTER TABLE "purchase_lines" ADD COLUMN "recommended_retail_price" DECIMAL(14,2);
ALTER TABLE "stock_batches" ADD COLUMN "recommended_retail_price" DECIMAL(14,2);

ALTER TABLE "purchase_lines"
  ADD CONSTRAINT "purchase_lines_retail_price_nonneg" CHECK (recommended_retail_price IS NULL OR recommended_retail_price >= 0);
ALTER TABLE "stock_batches"
  ADD CONSTRAINT "stock_batches_retail_price_nonneg" CHECK (recommended_retail_price IS NULL OR recommended_retail_price >= 0);
