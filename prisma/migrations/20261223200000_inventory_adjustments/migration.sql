-- Stage 7: inventory & batch management. Additive only: no data is changed or removed.

-- One request id per adjustment form submission, so a resubmitted form
-- (double click, retry, back + submit) can't adjust stock twice.
ALTER TABLE "stock_adjustments" ADD COLUMN     "request_id" UUID;
CREATE UNIQUE INDEX "stock_adjustments_request_id_key" ON "stock_adjustments"("request_id");

-- Stock movement report: filter by movement type within a date range.
CREATE INDEX "stock_movements_movement_type_movement_date_idx" ON "stock_movements"("movement_type", "movement_date");

-- Loss reasons can only reduce stock; increases must be a count correction,
-- "other" (with its mandatory note) or the reversal of an earlier decrease.
ALTER TABLE stock_adjustments
  ADD CONSTRAINT stock_adjustments_reason_direction CHECK (
    reason IN ('COUNT_CORRECTION', 'OTHER', 'REVERSAL') OR quantity_change < 0);
