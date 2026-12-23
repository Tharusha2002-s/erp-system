-- =============================================================================
-- Stage 5: purchase workflow
--
-- Hand-edited: Prisma's generated SQL dropped and re-created purchases.status
-- (data loss if rows existed). This version converts the column IN PLACE and
-- maps existing values explicitly, so no row or value is lost:
--   POSTED -> ORDERED, VOIDED -> CANCELLED.
-- (At the time of writing the purchases table was empty in every environment.)
-- =============================================================================

-- CreateEnum
CREATE TYPE "purchase_status" AS ENUM ('DRAFT', 'ORDERED', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CANCELLED');

-- The old void-fields CHECK refers to 'VOIDED'; replaced below.
ALTER TABLE "purchases" DROP CONSTRAINT "purchases_void_fields";

-- Convert purchases.status in place (record_status -> purchase_status)
ALTER TABLE "purchases" ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE "purchases" ALTER COLUMN "status" TYPE "purchase_status"
  USING (CASE "status"::text WHEN 'VOIDED' THEN 'CANCELLED' ELSE 'ORDERED' END)::"purchase_status";
ALTER TABLE "purchases" ALTER COLUMN "status" SET DEFAULT 'DRAFT';

-- AlterTable: quantity received through confirmed GRNs (maintained by Stage 6)
ALTER TABLE "purchase_lines" ADD COLUMN "received_quantity" DECIMAL(14,3) NOT NULL DEFAULT 0;

-- CreateIndex
CREATE INDEX "purchases_status_purchase_date_idx" ON "purchases"("status", "purchase_date");

-- ---------------------------------------------------------------------------
-- Hand-written guards
-- ---------------------------------------------------------------------------
-- Cancellation details (stored in voided_at / voided_by_id / void_reason) are
-- present exactly when the purchase is CANCELLED.
ALTER TABLE "purchases"
  ADD CONSTRAINT "purchases_cancel_fields" CHECK ((status = 'CANCELLED') =
    (voided_at IS NOT NULL AND voided_by_id IS NOT NULL AND coalesce(btrim(void_reason), '') <> ''));

-- Drafts have no financial effect: nothing paid or adjusted.
ALTER TABLE "purchases"
  ADD CONSTRAINT "purchases_draft_has_no_money" CHECK (status <> 'DRAFT' OR (paid_amount = 0 AND adjusted_amount = 0));

-- Received quantity can never exceed the ordered quantity (or go negative).
ALTER TABLE "purchase_lines"
  ADD CONSTRAINT "purchase_lines_received_range" CHECK (received_quantity >= 0 AND received_quantity <= quantity);
