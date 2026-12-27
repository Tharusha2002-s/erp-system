-- Opening outstanding balances (T124, owner's request 27 Dec 2026): what a
-- shop already owed, or what was already owed to a supplier, before the
-- business started using the ERP. Entered when the shop / supplier is created
-- (or later on its page). Neither is a sale, purchase, expense, profit, stock
-- or cash movement; payments settle them like invoices and purchases.
--
--   Shop:     a shop balance adjustment INCREASE of the new type
--             OPENING_BALANCE (SBA- number, existing receivable item; at most
--             one in force per shop, checked under the shop row lock).
--   Supplier: a new supplier_opening_balances record (SOB- number), a payable
--             item that supplier payment allocations can target instead of a
--             purchase. At most one POSTED per supplier (supplier row lock);
--             a mistake is voided (only while unpaid) and entered again.
--
-- (The SOB numbering series is inserted by the next migration: a new enum
-- value can't be used in the transaction that adds it.)

-- AlterEnum
ALTER TYPE "shop_adjustment_type" ADD VALUE 'OPENING_BALANCE';

-- AlterEnum
ALTER TYPE "document_type" ADD VALUE 'SUPPLIER_OPENING_BALANCE';

-- CreateTable
CREATE TABLE "supplier_opening_balances" (
    "id" UUID NOT NULL,
    "balance_number" TEXT NOT NULL,
    "supplier_id" UUID NOT NULL,
    "supplier_name_snapshot" TEXT NOT NULL,
    "balance_date" DATE NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "paid_amount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "payment_status" "payment_status" NOT NULL DEFAULT 'UNPAID',
    "notes" TEXT,
    "status" "record_status" NOT NULL DEFAULT 'POSTED',
    "request_id" UUID,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "voided_at" TIMESTAMPTZ(6),
    "voided_by_id" UUID,
    "void_reason" TEXT,

    CONSTRAINT "supplier_opening_balances_pkey" PRIMARY KEY ("id")
);

-- AlterTable: an allocation pays a purchase OR an opening balance.
ALTER TABLE "supplier_payment_allocations" ADD COLUMN     "opening_balance_id" UUID,
ALTER COLUMN "purchase_id" DROP NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "supplier_opening_balances_balance_number_key" ON "supplier_opening_balances"("balance_number");

-- CreateIndex
CREATE UNIQUE INDEX "supplier_opening_balances_request_id_key" ON "supplier_opening_balances"("request_id");

-- CreateIndex
CREATE INDEX "supplier_opening_balances_supplier_id_balance_date_idx" ON "supplier_opening_balances"("supplier_id", "balance_date");

-- CreateIndex
CREATE INDEX "supplier_payment_allocations_opening_balance_id_idx" ON "supplier_payment_allocations"("opening_balance_id");

-- CreateIndex
CREATE UNIQUE INDEX "supplier_payment_allocations_supplier_payment_id_opening_ba_key" ON "supplier_payment_allocations"("supplier_payment_id", "opening_balance_id");

-- AddForeignKey
ALTER TABLE "supplier_payment_allocations" ADD CONSTRAINT "supplier_payment_allocations_opening_balance_id_fkey" FOREIGN KEY ("opening_balance_id") REFERENCES "supplier_opening_balances"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_opening_balances" ADD CONSTRAINT "supplier_opening_balances_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_opening_balances" ADD CONSTRAINT "supplier_opening_balances_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_opening_balances" ADD CONSTRAINT "supplier_opening_balances_voided_by_id_fkey" FOREIGN KEY ("voided_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Hand-written guards
-- ---------------------------------------------------------------------------
-- A supplier payment allocation targets exactly one payable item.
ALTER TABLE supplier_payment_allocations
  ADD CONSTRAINT supplier_payment_allocations_one_target CHECK (num_nonnulls(purchase_id, opening_balance_id) = 1);

ALTER TABLE supplier_opening_balances
  ADD CONSTRAINT supplier_openings_amount_pos CHECK (amount > 0),
  ADD CONSTRAINT supplier_openings_name CHECK (btrim(supplier_name_snapshot) <> ''),
  -- Paid never exceeds the amount (a payable never goes negative), and a
  -- voided opening balance carries no payments.
  ADD CONSTRAINT supplier_openings_paid CHECK (
    paid_amount >= 0 AND paid_amount <= amount AND (status = 'POSTED' OR paid_amount = 0)),
  ADD CONSTRAINT supplier_openings_payment_status CHECK (payment_status = CASE
    WHEN paid_amount >= amount THEN 'PAID'::payment_status
    WHEN paid_amount > 0       THEN 'PARTIALLY_PAID'::payment_status
    ELSE 'UNPAID'::payment_status END),
  ADD CONSTRAINT supplier_openings_void_fields CHECK ((status = 'VOIDED') =
    (voided_at IS NOT NULL AND voided_by_id IS NOT NULL AND coalesce(btrim(void_reason), '') <> ''));

-- Opening balances are never deleted or rewritten: only the payment caches
-- change, and a POSTED one may be voided once.
CREATE FUNCTION guard_supplier_opening_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'supplier opening balances are never deleted (void them instead)'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF (NEW.id, NEW.balance_number, NEW.supplier_id, NEW.supplier_name_snapshot, NEW.balance_date, NEW.amount,
      NEW.notes, NEW.request_id, NEW.created_by_id, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.balance_number, OLD.supplier_id, OLD.supplier_name_snapshot, OLD.balance_date, OLD.amount,
      OLD.notes, OLD.request_id, OLD.created_by_id, OLD.created_at)
     OR (OLD.status = 'VOIDED' AND (NEW.status, NEW.voided_at, NEW.voided_by_id, NEW.void_reason)
                                   IS DISTINCT FROM (OLD.status, OLD.voided_at, OLD.voided_by_id, OLD.void_reason)) THEN
    RAISE EXCEPTION 'opening balance % is posted and can''t be changed', OLD.balance_number
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER supplier_opening_balances_guard
  BEFORE UPDATE OR DELETE ON supplier_opening_balances
  FOR EACH ROW EXECUTE FUNCTION guard_supplier_opening_change();
