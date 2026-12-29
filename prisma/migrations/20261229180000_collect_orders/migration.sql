-- Collect order, then deliver (T134, owner's request and decisions 29 Dec 2026).
-- Replaces the T132 shop orders (shop_orders / shop_order_lines, never used:
-- the migration stops if they hold anything).
--
-- Every sale now starts as an order collected from the shop: a delivery
-- invoice with an ORD- order number and fulfilment PENDING_DELIVERY. It is a
-- sale from its order date (delivery_date): stock leaves the chosen batches,
-- revenue, cost and profit count. It is NOT in the shop's outstanding balance
-- and takes no payment until it is delivered; then fulfilment becomes
-- DELIVERED (once, with delivered_on/at/by and the payment summary snapshot
-- previous_balance / received_at_delivery) and it joins the balance.
-- Existing invoices keep fulfilment DELIVERED (the column default) and no
-- order number.

-- The T132 order tables must be empty: nothing is deleted with them.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM shop_orders) OR EXISTS (SELECT 1 FROM shop_order_lines) OR EXISTS (SELECT 1 FROM deliveries WHERE order_id IS NOT NULL) THEN
    RAISE EXCEPTION 'shop_orders holds records: stopped, nothing was changed';
  END IF;
END;
$$;

-- The T132 guard reads deliveries.order_id: dropped before the column.
DROP TRIGGER deliveries_order_fields_guard ON deliveries;
DROP FUNCTION guard_delivery_order_fields();
DROP TRIGGER shop_orders_guard ON shop_orders;
DROP FUNCTION guard_shop_order_change();
DROP TRIGGER shop_order_lines_append_only ON shop_order_lines;

-- CreateEnum
CREATE TYPE "fulfilment_status" AS ENUM ('PENDING_DELIVERY', 'DELIVERED');

-- DropForeignKey
ALTER TABLE "deliveries" DROP CONSTRAINT "deliveries_order_id_fkey";

-- DropForeignKey
ALTER TABLE "shop_orders" DROP CONSTRAINT "shop_orders_shop_id_fkey";

-- DropForeignKey
ALTER TABLE "shop_orders" DROP CONSTRAINT "shop_orders_created_by_id_fkey";

-- DropForeignKey
ALTER TABLE "shop_orders" DROP CONSTRAINT "shop_orders_closed_by_id_fkey";

-- DropForeignKey
ALTER TABLE "shop_order_lines" DROP CONSTRAINT "shop_order_lines_order_id_fkey";

-- DropForeignKey
ALTER TABLE "shop_order_lines" DROP CONSTRAINT "shop_order_lines_product_id_fkey";

-- DropIndex
DROP INDEX "deliveries_order_id_idx";

-- AlterTable
ALTER TABLE "deliveries" DROP COLUMN "order_id",
ADD COLUMN     "delivered_at" TIMESTAMPTZ(6),
ADD COLUMN     "delivered_by_id" UUID,
ADD COLUMN     "delivered_on" DATE,
ADD COLUMN     "fulfilment_status" "fulfilment_status" NOT NULL DEFAULT 'DELIVERED',
ADD COLUMN     "order_number" TEXT;

-- DropTable
DROP TABLE "shop_orders";

-- DropTable
DROP TABLE "shop_order_lines";

-- DropEnum
DROP TYPE "shop_order_status";

-- CreateIndex
CREATE UNIQUE INDEX "deliveries_order_number_key" ON "deliveries"("order_number");

-- CreateIndex
CREATE INDEX "deliveries_fulfilment_status_delivery_date_idx" ON "deliveries"("fulfilment_status", "delivery_date");

-- AddForeignKey
ALTER TABLE "deliveries" ADD CONSTRAINT "deliveries_delivered_by_id_fkey" FOREIGN KEY ("delivered_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ---------------------------------------------------------------------------
-- Hand-written guards
-- ---------------------------------------------------------------------------
ALTER TABLE deliveries
  ADD CONSTRAINT deliveries_order_number CHECK (order_number IS NULL OR btrim(order_number) <> ''),
  -- Waiting for delivery: an order, with nothing delivered, paid or reduced yet.
  ADD CONSTRAINT deliveries_pending_order CHECK (
    fulfilment_status = 'DELIVERED' OR (
      order_number IS NOT NULL AND delivered_on IS NULL AND delivered_at IS NULL AND delivered_by_id IS NULL
      AND previous_balance IS NULL AND received_at_delivery IS NULL AND paid_amount = 0 AND adjusted_amount = 0)),
  -- A delivered order says when, by whom, and what the shop owed and paid at the visit.
  ADD CONSTRAINT deliveries_delivered_order CHECK (
    order_number IS NULL OR fulfilment_status = 'PENDING_DELIVERY' OR (
      delivered_on IS NOT NULL AND delivered_at IS NOT NULL AND delivered_by_id IS NOT NULL
      AND previous_balance IS NOT NULL AND received_at_delivery IS NOT NULL)),
  -- Delivered on or after the order date.
  ADD CONSTRAINT deliveries_delivered_after_order CHECK (delivered_on IS NULL OR delivered_on >= delivery_date);

-- The order number never changes; an order is delivered once (never back to
-- pending), only while it is posted; the delivery fields and the payment
-- summary are written only by that one change.
CREATE FUNCTION guard_delivery_fulfilment() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  delivering boolean := OLD.fulfilment_status = 'PENDING_DELIVERY' AND NEW.fulfilment_status = 'DELIVERED';
BEGIN
  IF NEW.order_number IS DISTINCT FROM OLD.order_number THEN
    RAISE EXCEPTION 'invoice %: its order number never changes', OLD.invoice_number
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.fulfilment_status = 'DELIVERED' AND NEW.fulfilment_status <> 'DELIVERED' THEN
    RAISE EXCEPTION 'invoice % has been delivered: it can''t go back to pending', OLD.invoice_number
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF delivering AND (OLD.status <> 'POSTED' OR NEW.status <> 'POSTED') THEN
    RAISE EXCEPTION 'order % is cancelled: it can''t be delivered', OLD.order_number
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF NOT delivering AND (NEW.delivered_on, NEW.delivered_at, NEW.delivered_by_id, NEW.previous_balance, NEW.received_at_delivery)
     IS DISTINCT FROM (OLD.delivered_on, OLD.delivered_at, OLD.delivered_by_id, OLD.previous_balance, OLD.received_at_delivery) THEN
    RAISE EXCEPTION 'invoice %: its delivery and payment summary are recorded once, when it is delivered', OLD.invoice_number
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER deliveries_fulfilment_guard
  BEFORE UPDATE ON deliveries
  FOR EACH ROW EXECUTE FUNCTION guard_delivery_fulfilment();
