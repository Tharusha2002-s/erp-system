-- =============================================================================
-- Stage 9: payments and financial management
--
-- Additive only. Payments, supplier payments, expenses and the cashbook use
-- the approved Stage 1 tables; this adds manual shop balance adjustments,
-- one-time request ids, payment targets for balance increases, and guards.
-- (The numbering series for adjustments is inserted by the next migration:
-- a new enum value can't be used in the transaction that adds it.)
-- =============================================================================

-- CreateEnum
CREATE TYPE "shop_adjustment_type" AS ENUM ('DISCOUNT', 'BAD_DEBT_WRITE_OFF', 'CORRECTION', 'OTHER', 'REVERSAL');

-- CreateEnum
CREATE TYPE "balance_direction" AS ENUM ('INCREASE', 'REDUCTION');

-- AlterEnum
ALTER TYPE "document_type" ADD VALUE 'SHOP_ADJUSTMENT';

-- AlterTable
ALTER TABLE "cashbook_entries" ADD COLUMN     "request_id" UUID;

-- AlterTable
ALTER TABLE "customer_payment_allocations" ADD COLUMN     "balance_adjustment_id" UUID,
ALTER COLUMN "delivery_id" DROP NOT NULL;

-- AlterTable
ALTER TABLE "customer_payments" ADD COLUMN     "request_id" UUID;

-- AlterTable
ALTER TABLE "expenses" ADD COLUMN     "notes" TEXT,
ADD COLUMN     "request_id" UUID;

-- AlterTable
ALTER TABLE "supplier_payments" ADD COLUMN     "request_id" UUID;

-- CreateTable
CREATE TABLE "shop_balance_adjustments" (
    "id" UUID NOT NULL,
    "adjustment_number" TEXT NOT NULL,
    "shop_id" UUID NOT NULL,
    "shop_name_snapshot" TEXT NOT NULL,
    "adjustment_date" DATE NOT NULL,
    "direction" "balance_direction" NOT NULL,
    "type" "shop_adjustment_type" NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "balance_before" DECIMAL(14,2) NOT NULL,
    "balance_after" DECIMAL(14,2) NOT NULL,
    "reason" TEXT NOT NULL,
    "notes" TEXT,
    "paid_amount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "adjusted_amount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "payment_status" "payment_status" NOT NULL DEFAULT 'UNPAID',
    "reversal_of_id" UUID,
    "request_id" UUID,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "shop_balance_adjustments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "shop_adjustment_allocations" (
    "id" UUID NOT NULL,
    "adjustment_id" UUID NOT NULL,
    "delivery_id" UUID,
    "item_adjustment_id" UUID,
    "amount" DECIMAL(14,2) NOT NULL,

    CONSTRAINT "shop_adjustment_allocations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "shop_balance_adjustments_adjustment_number_key" ON "shop_balance_adjustments"("adjustment_number");

-- CreateIndex
CREATE UNIQUE INDEX "shop_balance_adjustments_reversal_of_id_key" ON "shop_balance_adjustments"("reversal_of_id");

-- CreateIndex
CREATE UNIQUE INDEX "shop_balance_adjustments_request_id_key" ON "shop_balance_adjustments"("request_id");

-- CreateIndex
CREATE INDEX "shop_balance_adjustments_shop_id_adjustment_date_idx" ON "shop_balance_adjustments"("shop_id", "adjustment_date");

-- CreateIndex
CREATE INDEX "shop_balance_adjustments_adjustment_date_idx" ON "shop_balance_adjustments"("adjustment_date");

-- CreateIndex
CREATE INDEX "shop_balance_adjustments_type_adjustment_date_idx" ON "shop_balance_adjustments"("type", "adjustment_date");

-- CreateIndex
CREATE INDEX "shop_adjustment_allocations_delivery_id_idx" ON "shop_adjustment_allocations"("delivery_id");

-- CreateIndex
CREATE INDEX "shop_adjustment_allocations_item_adjustment_id_idx" ON "shop_adjustment_allocations"("item_adjustment_id");

-- CreateIndex
CREATE UNIQUE INDEX "shop_adjustment_allocations_adjustment_id_delivery_id_key" ON "shop_adjustment_allocations"("adjustment_id", "delivery_id");

-- CreateIndex
CREATE UNIQUE INDEX "shop_adjustment_allocations_adjustment_id_item_adjustment_i_key" ON "shop_adjustment_allocations"("adjustment_id", "item_adjustment_id");

-- CreateIndex
CREATE UNIQUE INDEX "cashbook_entries_request_id_key" ON "cashbook_entries"("request_id");

-- CreateIndex
CREATE INDEX "customer_payment_allocations_balance_adjustment_id_idx" ON "customer_payment_allocations"("balance_adjustment_id");

-- CreateIndex
CREATE UNIQUE INDEX "customer_payment_allocations_payment_id_balance_adjustment__key" ON "customer_payment_allocations"("payment_id", "balance_adjustment_id");

-- CreateIndex
CREATE UNIQUE INDEX "customer_payments_request_id_key" ON "customer_payments"("request_id");

-- CreateIndex
CREATE UNIQUE INDEX "expenses_request_id_key" ON "expenses"("request_id");

-- CreateIndex
CREATE UNIQUE INDEX "supplier_payments_request_id_key" ON "supplier_payments"("request_id");

-- AddForeignKey
ALTER TABLE "customer_payment_allocations" ADD CONSTRAINT "customer_payment_allocations_balance_adjustment_id_fkey" FOREIGN KEY ("balance_adjustment_id") REFERENCES "shop_balance_adjustments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shop_balance_adjustments" ADD CONSTRAINT "shop_balance_adjustments_shop_id_fkey" FOREIGN KEY ("shop_id") REFERENCES "shops"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shop_balance_adjustments" ADD CONSTRAINT "shop_balance_adjustments_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shop_balance_adjustments" ADD CONSTRAINT "shop_balance_adjustments_reversal_of_id_fkey" FOREIGN KEY ("reversal_of_id") REFERENCES "shop_balance_adjustments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shop_adjustment_allocations" ADD CONSTRAINT "shop_adjustment_allocations_adjustment_id_fkey" FOREIGN KEY ("adjustment_id") REFERENCES "shop_balance_adjustments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shop_adjustment_allocations" ADD CONSTRAINT "shop_adjustment_allocations_delivery_id_fkey" FOREIGN KEY ("delivery_id") REFERENCES "deliveries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shop_adjustment_allocations" ADD CONSTRAINT "shop_adjustment_allocations_item_adjustment_id_fkey" FOREIGN KEY ("item_adjustment_id") REFERENCES "shop_balance_adjustments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Hand-written guards
-- ---------------------------------------------------------------------------
-- Expenses: what it was for is always stated.
ALTER TABLE expenses
  ADD CONSTRAINT expenses_payee_not_blank CHECK (payee IS NULL OR btrim(payee) <> '');

-- A payment allocation targets exactly one receivable item.
ALTER TABLE customer_payment_allocations
  ADD CONSTRAINT customer_payment_allocations_one_target CHECK (num_nonnulls(delivery_id, balance_adjustment_id) = 1);

ALTER TABLE shop_balance_adjustments
  ADD CONSTRAINT shop_adjustments_amount_pos CHECK (amount > 0),
  ADD CONSTRAINT shop_adjustments_reason CHECK (btrim(reason) <> '' AND btrim(shop_name_snapshot) <> ''),
  -- Balance before/after are consistent and a receivable never goes negative (no customer credit).
  ADD CONSTRAINT shop_adjustments_balance CHECK (
    balance_before >= 0 AND balance_after >= 0
    AND balance_after = balance_before + CASE WHEN direction = 'INCREASE' THEN amount ELSE -amount END),
  -- Discounts and write-offs only reduce what the shop owes.
  ADD CONSTRAINT shop_adjustments_type_direction CHECK (type NOT IN ('DISCOUNT', 'BAD_DEBT_WRITE_OFF') OR direction = 'REDUCTION'),
  ADD CONSTRAINT shop_adjustments_reversal CHECK ((type = 'REVERSAL') = (reversal_of_id IS NOT NULL)),
  -- Receivable-item caches exist only on increases.
  ADD CONSTRAINT shop_adjustments_item_amounts CHECK (
    paid_amount >= 0 AND adjusted_amount >= 0 AND paid_amount + adjusted_amount <= amount
    AND (direction = 'INCREASE' OR (paid_amount = 0 AND adjusted_amount = 0))),
  ADD CONSTRAINT shop_adjustments_payment_status CHECK (payment_status = CASE
    WHEN paid_amount + adjusted_amount >= amount THEN 'PAID'::payment_status
    WHEN paid_amount + adjusted_amount > 0       THEN 'PARTIALLY_PAID'::payment_status
    ELSE 'UNPAID'::payment_status END);

ALTER TABLE shop_adjustment_allocations
  ADD CONSTRAINT shop_adjustment_allocations_amount_pos CHECK (amount > 0),
  ADD CONSTRAINT shop_adjustment_allocations_one_target CHECK (num_nonnulls(delivery_id, item_adjustment_id) = 1);

-- How a reduction was applied is history: never edited or deleted.
CREATE TRIGGER shop_adjustment_allocations_append_only
  BEFORE UPDATE OR DELETE ON shop_adjustment_allocations
  FOR EACH ROW EXECUTE FUNCTION reject_ledger_change();

-- Adjustments are never deleted or rewritten; only an increase's payment caches change.
CREATE FUNCTION guard_shop_adjustment_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'shop balance adjustments are never deleted (reverse them instead)'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF (NEW.id, NEW.adjustment_number, NEW.shop_id, NEW.shop_name_snapshot, NEW.adjustment_date, NEW.direction, NEW.type,
      NEW.amount, NEW.balance_before, NEW.balance_after, NEW.reason, NEW.notes, NEW.reversal_of_id, NEW.request_id,
      NEW.created_by_id, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.adjustment_number, OLD.shop_id, OLD.shop_name_snapshot, OLD.adjustment_date, OLD.direction, OLD.type,
      OLD.amount, OLD.balance_before, OLD.balance_after, OLD.reason, OLD.notes, OLD.reversal_of_id, OLD.request_id,
      OLD.created_by_id, OLD.created_at) THEN
    RAISE EXCEPTION 'adjustment % is posted and can''t be changed', OLD.adjustment_number
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER shop_balance_adjustments_guard
  BEFORE UPDATE OR DELETE ON shop_balance_adjustments
  FOR EACH ROW EXECUTE FUNCTION guard_shop_adjustment_change();
