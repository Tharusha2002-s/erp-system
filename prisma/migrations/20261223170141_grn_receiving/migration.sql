-- =============================================================================
-- Stage 6: goods receiving (GRN)
--
-- Hand-written (Prisma's diff added NOT NULL columns without values). New
-- required columns are added, BACKFILLED from existing data, then made NOT
-- NULL, so this is safe even if GRN lines already existed.
-- =============================================================================

-- GRN header: supplier delivery reference + one-time submission id
ALTER TABLE "goods_received_notes" ADD COLUMN "delivery_reference" TEXT,
ADD COLUMN "request_id" UUID;
CREATE UNIQUE INDEX "goods_received_notes_request_id_key" ON "goods_received_notes"("request_id");
CREATE INDEX "goods_received_notes_received_at_idx" ON "goods_received_notes"("received_at");

-- GRN lines: buying price snapshot, accepted value, closed-short flag
ALTER TABLE "grn_lines" ADD COLUMN "unit_cost" DECIMAL(14,4);
UPDATE "grn_lines" g SET "unit_cost" = pl."unit_cost" FROM "purchase_lines" pl WHERE pl."id" = g."purchase_line_id";
ALTER TABLE "grn_lines" ALTER COLUMN "unit_cost" SET NOT NULL;

ALTER TABLE "grn_lines" ADD COLUMN "accepted_value" DECIMAL(14,2);
UPDATE "grn_lines" SET "accepted_value" = round("quantity_accepted" * "unit_cost", 2);
ALTER TABLE "grn_lines" ALTER COLUMN "accepted_value" SET NOT NULL;

ALTER TABLE "grn_lines" ADD COLUMN "closes_line" BOOLEAN NOT NULL DEFAULT false;

-- Purchase lines: shortfall closed as "will not be delivered"
ALTER TABLE "purchase_lines" ADD COLUMN "closed_quantity" DECIMAL(14,3) NOT NULL DEFAULT 0;

-- ---------------------------------------------------------------------------
-- Hand-written guards
-- ---------------------------------------------------------------------------
-- Received + closed can never exceed what was ordered (replaces the Stage 5
-- received-only check). This is the database-level over-receiving guard.
ALTER TABLE "purchase_lines" DROP CONSTRAINT "purchase_lines_received_range";
ALTER TABLE "purchase_lines"
  ADD CONSTRAINT "purchase_lines_receipt_range" CHECK (
    received_quantity >= 0 AND closed_quantity >= 0 AND received_quantity + closed_quantity <= quantity);

ALTER TABLE "grn_lines"
  ADD CONSTRAINT "grn_lines_unit_cost_nonneg" CHECK (unit_cost >= 0),
  ADD CONSTRAINT "grn_lines_accepted_value" CHECK (accepted_value = round(quantity_accepted * unit_cost, 2)),
  -- Closing a line only makes sense when something is still missing.
  ADD CONSTRAINT "grn_lines_close_needs_short" CHECK (NOT closes_line OR quantity_short > 0);

ALTER TABLE "goods_received_notes"
  ADD CONSTRAINT "grn_delivery_reference_not_blank" CHECK (delivery_reference IS NULL OR btrim(delivery_reference) <> '');
