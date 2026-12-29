-- Two-stage shop orders (T132, owner's request and decisions 29 Dec 2026).
--
-- 1. shop_orders / shop_order_lines: an order collected on a first visit
--    (ORD- number). Not a sale: no stock, revenue, profit, payment,
--    receivable, cash or business balance. Lines are append-only: the order
--    as collected is kept; what was delivered is read from its deliveries.
-- 2. deliveries.order_id: the delivery (the actual sale, unchanged) that
--    fulfils an order; one order may be delivered over several visits.
-- 3. deliveries.previous_balance / received_at_delivery: set once when a
--    delivery is saved, for the printed payment summary (what the shop owed
--    before, what it paid with this delivery). Null on older invoices.
--
-- (The ORD numbering series is inserted by the next migration: a new enum
-- value can't be used in the transaction that adds it.)

-- CreateEnum
CREATE TYPE "shop_order_status" AS ENUM ('PENDING', 'PARTIALLY_DELIVERED', 'DELIVERED', 'CANCELLED');

-- AlterEnum
ALTER TYPE "document_type" ADD VALUE 'SHOP_ORDER';

-- AlterTable
ALTER TABLE "deliveries" ADD COLUMN     "order_id" UUID,
ADD COLUMN     "previous_balance" DECIMAL(14,2),
ADD COLUMN     "received_at_delivery" DECIMAL(14,2);

-- CreateTable
CREATE TABLE "shop_orders" (
    "id" UUID NOT NULL,
    "order_number" TEXT NOT NULL,
    "shop_id" UUID NOT NULL,
    "order_date" DATE NOT NULL,
    "status" "shop_order_status" NOT NULL DEFAULT 'PENDING',
    "shop_name_snapshot" TEXT NOT NULL,
    "shop_owner_name_snapshot" TEXT,
    "shop_phone_snapshot" TEXT,
    "shop_address_snapshot" TEXT,
    "expected_total" DECIMAL(14,2) NOT NULL,
    "notes" TEXT,
    "request_id" UUID,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "closed_at" TIMESTAMPTZ(6),
    "closed_by_id" UUID,
    "close_reason" TEXT,

    CONSTRAINT "shop_orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "shop_order_lines" (
    "id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "line_no" INTEGER NOT NULL,
    "product_id" UUID NOT NULL,
    "product_name_en_snapshot" TEXT NOT NULL,
    "product_name_si_snapshot" TEXT,
    "invoice_display_name_snapshot" TEXT NOT NULL,
    "unit_name_snapshot" TEXT NOT NULL,
    "quantity" DECIMAL(14,3) NOT NULL,
    "unit_price" DECIMAL(14,2) NOT NULL,
    "line_total" DECIMAL(14,2) NOT NULL,

    CONSTRAINT "shop_order_lines_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "shop_orders_order_number_key" ON "shop_orders"("order_number");

-- CreateIndex
CREATE UNIQUE INDEX "shop_orders_request_id_key" ON "shop_orders"("request_id");

-- CreateIndex
CREATE INDEX "shop_orders_shop_id_order_date_idx" ON "shop_orders"("shop_id", "order_date");

-- CreateIndex
CREATE INDEX "shop_orders_status_order_date_idx" ON "shop_orders"("status", "order_date");

-- CreateIndex
CREATE INDEX "shop_order_lines_product_id_idx" ON "shop_order_lines"("product_id");

-- CreateIndex
CREATE UNIQUE INDEX "shop_order_lines_order_id_line_no_key" ON "shop_order_lines"("order_id", "line_no");

-- CreateIndex
CREATE UNIQUE INDEX "shop_order_lines_order_id_product_id_key" ON "shop_order_lines"("order_id", "product_id");

-- CreateIndex
CREATE INDEX "deliveries_order_id_idx" ON "deliveries"("order_id");

-- AddForeignKey
ALTER TABLE "deliveries" ADD CONSTRAINT "deliveries_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "shop_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shop_orders" ADD CONSTRAINT "shop_orders_shop_id_fkey" FOREIGN KEY ("shop_id") REFERENCES "shops"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shop_orders" ADD CONSTRAINT "shop_orders_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shop_orders" ADD CONSTRAINT "shop_orders_closed_by_id_fkey" FOREIGN KEY ("closed_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shop_order_lines" ADD CONSTRAINT "shop_order_lines_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "shop_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shop_order_lines" ADD CONSTRAINT "shop_order_lines_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ---------------------------------------------------------------------------
-- Hand-written guards
-- ---------------------------------------------------------------------------
ALTER TABLE shop_orders
  ADD CONSTRAINT shop_orders_expected_total CHECK (expected_total >= 0),
  ADD CONSTRAINT shop_orders_shop_name CHECK (btrim(shop_name_snapshot) <> ''),
  -- Closed (delivered or cancelled) exactly when the closing fields are set; a cancellation says why.
  ADD CONSTRAINT shop_orders_closed_fields CHECK (
    (status IN ('DELIVERED', 'CANCELLED')) = (closed_at IS NOT NULL AND closed_by_id IS NOT NULL)
    AND (status <> 'CANCELLED' OR coalesce(btrim(close_reason), '') <> ''));

ALTER TABLE shop_order_lines
  ADD CONSTRAINT shop_order_lines_quantity_pos CHECK (quantity > 0),
  ADD CONSTRAINT shop_order_lines_price CHECK (unit_price >= 0),
  ADD CONSTRAINT shop_order_lines_total CHECK (line_total = round(quantity * unit_price, 2)),
  ADD CONSTRAINT shop_order_lines_names CHECK (btrim(product_name_en_snapshot) <> '' AND btrim(invoice_display_name_snapshot) <> '' AND btrim(unit_name_snapshot) <> '');

-- The order as collected is never rewritten.
CREATE TRIGGER shop_order_lines_append_only
  BEFORE UPDATE OR DELETE ON shop_order_lines
  FOR EACH ROW EXECUTE FUNCTION reject_ledger_change();

-- Orders are never deleted; what was collected never changes; only the status
-- (and its closing fields) moves, and a cancelled order stays cancelled.
CREATE FUNCTION guard_shop_order_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'shop orders are never deleted (cancel them instead)'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF (NEW.id, NEW.order_number, NEW.shop_id, NEW.order_date, NEW.shop_name_snapshot, NEW.shop_owner_name_snapshot,
      NEW.shop_phone_snapshot, NEW.shop_address_snapshot, NEW.expected_total, NEW.notes, NEW.request_id, NEW.created_by_id, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.order_number, OLD.shop_id, OLD.order_date, OLD.shop_name_snapshot, OLD.shop_owner_name_snapshot,
      OLD.shop_phone_snapshot, OLD.shop_address_snapshot, OLD.expected_total, OLD.notes, OLD.request_id, OLD.created_by_id, OLD.created_at) THEN
    RAISE EXCEPTION 'order % was collected as it is: only its status changes', OLD.order_number
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.status = 'CANCELLED' AND NEW.status IS DISTINCT FROM OLD.status THEN
    RAISE EXCEPTION 'order % is cancelled', OLD.order_number
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER shop_orders_guard
  BEFORE UPDATE OR DELETE ON shop_orders
  FOR EACH ROW EXECUTE FUNCTION guard_shop_order_change();

-- A delivery's order and its payment-summary snapshot are set once, when it is saved.
CREATE FUNCTION guard_delivery_order_fields() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.order_id, NEW.previous_balance, NEW.received_at_delivery) IS DISTINCT FROM (OLD.order_id, OLD.previous_balance, OLD.received_at_delivery) THEN
    RAISE EXCEPTION 'invoice %: its order and payment summary are set when it is saved', OLD.invoice_number
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER deliveries_order_fields_guard
  BEFORE UPDATE ON deliveries
  FOR EACH ROW EXECUTE FUNCTION guard_delivery_order_fields();

ALTER TABLE deliveries
  ADD CONSTRAINT deliveries_summary_amounts CHECK ((previous_balance IS NULL OR previous_balance >= 0) AND (received_at_delivery IS NULL OR received_at_delivery >= 0));
