-- Business balance and paid-invoice reductions (T129, owner's decisions 28 Dec 2026).
--
-- 1. business_balance_entries: a manually controlled business balance, kept
--    apart from the cashbook. The owner sets an opening balance and adds or
--    deducts amounts, choosing the source: Cash or Sales revenue. Sales,
--    invoices and shop payments never change it on their own; posted supplier
--    payments and expenses (money actually paid out) reduce it when it is
--    read. Append-only: a mistake is reversed once by a new entry.
-- 2. customer_payments.replaces_payment_id: when an invoice edit cuts an
--    invoice below what the shop had paid on it, the receipt is voided (its
--    cashbook entry reversed) and a replacement receipt for the smaller
--    amount is issued in the same transaction; this links the two.
--
-- (The BAL numbering series is inserted by the next migration: a new enum
-- value can't be used in the transaction that adds it.)

-- CreateEnum
CREATE TYPE "business_balance_source" AS ENUM ('OPENING', 'CASH', 'SALES_REVENUE');

-- CreateEnum
CREATE TYPE "business_balance_direction" AS ENUM ('ADD', 'DEDUCT');

-- AlterEnum
ALTER TYPE "document_type" ADD VALUE 'BUSINESS_BALANCE_ENTRY';

-- AlterTable
ALTER TABLE "customer_payments" ADD COLUMN     "replaces_payment_id" UUID;

-- CreateTable
CREATE TABLE "business_balance_entries" (
    "id" UUID NOT NULL,
    "entry_number" TEXT NOT NULL,
    "entry_date" DATE NOT NULL,
    "direction" "business_balance_direction" NOT NULL,
    "source" "business_balance_source" NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "description" TEXT NOT NULL,
    "reference" TEXT,
    "notes" TEXT,
    "reversal_of_id" UUID,
    "request_id" UUID,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "business_balance_entries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "business_balance_entries_entry_number_key" ON "business_balance_entries"("entry_number");

-- CreateIndex
CREATE UNIQUE INDEX "business_balance_entries_reversal_of_id_key" ON "business_balance_entries"("reversal_of_id");

-- CreateIndex
CREATE UNIQUE INDEX "business_balance_entries_request_id_key" ON "business_balance_entries"("request_id");

-- CreateIndex
CREATE INDEX "business_balance_entries_entry_date_idx" ON "business_balance_entries"("entry_date");

-- CreateIndex
CREATE INDEX "business_balance_entries_source_entry_date_idx" ON "business_balance_entries"("source", "entry_date");

-- CreateIndex
CREATE UNIQUE INDEX "customer_payments_replaces_payment_id_key" ON "customer_payments"("replaces_payment_id");

-- AddForeignKey
ALTER TABLE "customer_payments" ADD CONSTRAINT "customer_payments_replaces_payment_id_fkey" FOREIGN KEY ("replaces_payment_id") REFERENCES "customer_payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "business_balance_entries" ADD CONSTRAINT "business_balance_entries_reversal_of_id_fkey" FOREIGN KEY ("reversal_of_id") REFERENCES "business_balance_entries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "business_balance_entries" ADD CONSTRAINT "business_balance_entries_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ---------------------------------------------------------------------------
-- Hand-written guards
-- ---------------------------------------------------------------------------
ALTER TABLE business_balance_entries
  ADD CONSTRAINT business_balance_amount_pos CHECK (amount > 0),
  ADD CONSTRAINT business_balance_description CHECK (btrim(description) <> ''),
  -- An opening balance only ever adds; only its reversal deducts it.
  ADD CONSTRAINT business_balance_opening_adds CHECK (source <> 'OPENING' OR direction = 'ADD' OR reversal_of_id IS NOT NULL),
  ADD CONSTRAINT business_balance_not_self_reversal CHECK (reversal_of_id IS NULL OR reversal_of_id <> id);

-- Ledger rows are corrected by new reversing rows, never edited or deleted.
CREATE TRIGGER business_balance_entries_append_only
  BEFORE UPDATE OR DELETE ON business_balance_entries
  FOR EACH ROW EXECUTE FUNCTION reject_ledger_change();

ALTER TABLE customer_payments
  ADD CONSTRAINT customer_payments_not_self_replacement CHECK (replaces_payment_id IS NULL OR replaces_payment_id <> id);
