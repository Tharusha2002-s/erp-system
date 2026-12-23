-- =============================================================================
-- Stage 8: shop deliveries and invoices
--
-- Additive only. The delivery/invoice tables already exist (approved Stage 1
-- schema); this adds idempotency, one-batch-once-per-invoice, and guards that
-- keep posted invoices unchanged.
-- =============================================================================

-- One-time form id: a resubmitted delivery form can't deliver (or invoice) twice.
ALTER TABLE "deliveries" ADD COLUMN "request_id" UUID;
CREATE UNIQUE INDEX "deliveries_request_id_key" ON "deliveries"("request_id");

-- A batch is allocated at most once per invoice (several batches of the same
-- product are separate lines, each with its own cost snapshot).
CREATE UNIQUE INDEX "delivery_lines_delivery_id_batch_id_key" ON "delivery_lines"("delivery_id", "batch_id");

-- ---------------------------------------------------------------------------
-- Hand-written guards
-- ---------------------------------------------------------------------------
ALTER TABLE deliveries
  ADD CONSTRAINT deliveries_shop_name_snapshot CHECK (btrim(shop_name_snapshot) <> '');

-- Invoice lines are history: never edited or deleted (void the delivery instead).
CREATE TRIGGER delivery_lines_append_only
  BEFORE UPDATE OR DELETE ON delivery_lines
  FOR EACH ROW EXECUTE FUNCTION reject_ledger_change();

-- A posted invoice keeps its number, shop, date, snapshots and totals. Only the
-- payment caches, internal notes and void fields may change, and a voided
-- invoice can't be reinstated. Invoices are never deleted.
CREATE FUNCTION guard_delivery_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'deliveries are never deleted (void the invoice instead)'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.invoice_number IS DISTINCT FROM OLD.invoice_number
     OR NEW.shop_id IS DISTINCT FROM OLD.shop_id
     OR NEW.delivery_date IS DISTINCT FROM OLD.delivery_date
     OR NEW.shop_name_snapshot IS DISTINCT FROM OLD.shop_name_snapshot
     OR NEW.shop_owner_name_snapshot IS DISTINCT FROM OLD.shop_owner_name_snapshot
     OR NEW.shop_phone_snapshot IS DISTINCT FROM OLD.shop_phone_snapshot
     OR NEW.shop_address_snapshot IS DISTINCT FROM OLD.shop_address_snapshot
     OR NEW.total_amount IS DISTINCT FROM OLD.total_amount
     OR NEW.shop_potential_profit IS DISTINCT FROM OLD.shop_potential_profit
     OR NEW.cogs_amount IS DISTINCT FROM OLD.cogs_amount
     OR NEW.invoice_note IS DISTINCT FROM OLD.invoice_note
     OR NEW.request_id IS DISTINCT FROM OLD.request_id
     OR NEW.created_by_id IS DISTINCT FROM OLD.created_by_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'invoice % is posted: its number, shop, date, snapshots and totals can''t change', OLD.invoice_number
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.status = 'VOIDED' AND NEW.status <> 'VOIDED' THEN
    RAISE EXCEPTION 'invoice % is voided and can''t be reinstated', OLD.invoice_number
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER deliveries_guard
  BEFORE UPDATE OR DELETE ON deliveries
  FOR EACH ROW EXECUTE FUNCTION guard_delivery_change();
