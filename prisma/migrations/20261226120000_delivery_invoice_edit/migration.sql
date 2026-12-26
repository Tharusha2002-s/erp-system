-- Editing a posted delivery invoice (T121, owner's decision 26 Dec 2026).
-- The invoice keeps its id and number; every edit is a new REVISION:
--   * the lines of the previous revision stay on record, marked replaced_at
--     (their stock went back to the same batches, DELIVERY_REVERSAL);
--   * the new lines carry the new revision number (their stock leaves the
--     chosen batches, DELIVERY_OUT);
--   * the invoice's shop, date, snapshots, totals and printed note change
--     only together with revision + 1.
-- Lines are still never deleted; nothing else on a line ever changes.

-- DropIndex: one line per batch now holds per revision (replaced lines keep theirs).
DROP INDEX "delivery_lines_delivery_id_batch_id_key";

-- AlterTable
ALTER TABLE "deliveries" ADD COLUMN     "edited_at" TIMESTAMPTZ(6),
ADD COLUMN     "edited_by_id" UUID,
ADD COLUMN     "revision" INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "delivery_lines" ADD COLUMN     "replaced_at" TIMESTAMPTZ(6),
ADD COLUMN     "revision" INTEGER NOT NULL DEFAULT 1;

-- CreateIndex
CREATE INDEX "delivery_lines_delivery_id_replaced_at_idx" ON "delivery_lines"("delivery_id", "replaced_at");

-- CreateIndex
CREATE UNIQUE INDEX "delivery_lines_delivery_id_revision_batch_id_key" ON "delivery_lines"("delivery_id", "revision", "batch_id");

-- AddForeignKey
ALTER TABLE "deliveries" ADD CONSTRAINT "deliveries_edited_by_id_fkey" FOREIGN KEY ("edited_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "deliveries"
  ADD CONSTRAINT deliveries_revision_positive CHECK (revision >= 1),
  ADD CONSTRAINT deliveries_edited_together CHECK ((edited_at IS NULL) = (edited_by_id IS NULL)),
  ADD CONSTRAINT deliveries_edited_when_revised CHECK ((revision = 1) = (edited_at IS NULL));
ALTER TABLE "delivery_lines"
  ADD CONSTRAINT delivery_lines_revision_positive CHECK (revision >= 1);

-- Invoice lines: never deleted; never changed, except that an edit marks the
-- lines it replaces (replaced_at set once, every other column unchanged).
DROP TRIGGER delivery_lines_append_only ON delivery_lines;

CREATE FUNCTION guard_delivery_line_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE'
     OR OLD.replaced_at IS NOT NULL
     OR NEW.replaced_at IS NULL
     OR (to_jsonb(NEW) - 'replaced_at') IS DISTINCT FROM (to_jsonb(OLD) - 'replaced_at') THEN
    RAISE EXCEPTION '% is append-only: % is not allowed (an invoice edit only marks the lines it replaces)', TG_TABLE_NAME, TG_OP
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER delivery_lines_append_only
  BEFORE UPDATE OR DELETE ON delivery_lines
  FOR EACH ROW EXECUTE FUNCTION guard_delivery_line_change();

-- Invoices: never deleted. The number, request id, creator and creation time
-- never change. The shop, date, snapshots, totals and printed note change only
-- in an edit, which raises the revision by exactly one on a posted invoice.
-- Payment caches, internal notes and void fields may change as before; a
-- voided invoice can't be reinstated (or edited).
CREATE OR REPLACE FUNCTION guard_delivery_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'deliveries are never deleted (void the invoice instead)'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.invoice_number IS DISTINCT FROM OLD.invoice_number
     OR NEW.request_id IS DISTINCT FROM OLD.request_id
     OR NEW.created_by_id IS DISTINCT FROM OLD.created_by_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'invoice % is posted: its number, request id, creator and creation time never change', OLD.invoice_number
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.revision IS DISTINCT FROM OLD.revision
     AND (NEW.revision <> OLD.revision + 1 OR OLD.status <> 'POSTED' OR NEW.status <> 'POSTED') THEN
    RAISE EXCEPTION 'invoice %: an edit raises the revision by one, on a posted invoice only', OLD.invoice_number
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.revision = OLD.revision AND (
       NEW.shop_id IS DISTINCT FROM OLD.shop_id
       OR NEW.delivery_date IS DISTINCT FROM OLD.delivery_date
       OR NEW.shop_name_snapshot IS DISTINCT FROM OLD.shop_name_snapshot
       OR NEW.shop_owner_name_snapshot IS DISTINCT FROM OLD.shop_owner_name_snapshot
       OR NEW.shop_phone_snapshot IS DISTINCT FROM OLD.shop_phone_snapshot
       OR NEW.shop_address_snapshot IS DISTINCT FROM OLD.shop_address_snapshot
       OR NEW.total_amount IS DISTINCT FROM OLD.total_amount
       OR NEW.shop_potential_profit IS DISTINCT FROM OLD.shop_potential_profit
       OR NEW.cogs_amount IS DISTINCT FROM OLD.cogs_amount
       OR NEW.invoice_note IS DISTINCT FROM OLD.invoice_note
       OR NEW.edited_at IS DISTINCT FROM OLD.edited_at
       OR NEW.edited_by_id IS DISTINCT FROM OLD.edited_by_id) THEN
    RAISE EXCEPTION 'invoice % is posted: its shop, date, snapshots and totals change only through an edit (new revision)', OLD.invoice_number
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.status = 'VOIDED' AND NEW.status <> 'VOIDED' THEN
    RAISE EXCEPTION 'invoice % is voided and can''t be reinstated', OLD.invoice_number
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;
