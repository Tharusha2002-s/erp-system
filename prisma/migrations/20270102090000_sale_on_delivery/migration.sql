-- A sale is recorded when it is delivered (T135, owner's request and decision
-- 2 Jan 2027). Replaces T134's "the order is the sale".
--
-- Collecting an order records no revenue, cost, profit, balance or payment and
-- takes no stock: its current lines only RESERVE stock in their batches.
-- Completing the delivery takes the stock (DELIVERY_OUT, dated the delivery
-- day) and makes it the sale: revenue, cost and profit count on the delivery
-- date (delivery_date = delivered_on), and the shop owes it.
--
-- 1. deliveries.order_date: the day an order was collected (null on invoices
--    delivered directly before T134). While an order waits for delivery,
--    delivery_date equals it.
-- 2. Existing data revised (the owner asked for it):
--    - delivered orders: their sale date becomes the day they were delivered;
--    - orders still waiting for delivery: the stock they took at collection
--      goes back to exactly its batches (DELIVERY_REVERSAL movements, dated
--      today; nothing is deleted) and is reserved from now on.
-- 3. Guards: the sale date moves to the delivery day only when the order is
--    delivered; a delivered order keeps its order date.

-- AlterTable
ALTER TABLE "deliveries" ADD COLUMN     "order_date" DATE;

-- 1. The order date of every order (before the guard below checks it).
UPDATE deliveries SET order_date = delivery_date WHERE order_number IS NOT NULL;

-- 2a. Delivered orders: sold on the day they were delivered. (The posted-invoice
--     guard allows a date change only through an edit; this one-time revision
--     is done with it paused.)
ALTER TABLE deliveries DISABLE TRIGGER deliveries_guard;
UPDATE deliveries SET delivery_date = delivered_on
WHERE order_number IS NOT NULL AND fulfilment_status = 'DELIVERED' AND delivered_on IS NOT NULL AND delivery_date <> delivered_on;
ALTER TABLE deliveries ENABLE TRIGGER deliveries_guard;

-- 2b. Orders waiting for delivery: the stock they took goes back to its batches
--     (one reversal per current line, running balance per batch), then it is
--     only reserved by those lines.
WITH lines AS (
  SELECT l.id AS line_id, l.batch_id, l.product_id, l.quantity, d.created_by_id, d.order_number,
         row_number() OVER (PARTITION BY l.batch_id ORDER BY d.created_at, l.line_no) AS rn
  FROM delivery_lines l JOIN deliveries d ON d.id = l.delivery_id
  WHERE d.order_number IS NOT NULL AND d.status = 'POSTED' AND d.fulfilment_status = 'PENDING_DELIVERY' AND l.replaced_at IS NULL
), moves AS (
  SELECT lines.*, b.remaining_quantity + SUM(lines.quantity) OVER (PARTITION BY lines.batch_id ORDER BY lines.rn) AS balance_after
  FROM lines JOIN stock_batches b ON b.id = lines.batch_id
)
INSERT INTO stock_movements (id, batch_id, product_id, movement_type, quantity_change, balance_after, movement_date, delivery_line_id, reason, created_by_id)
SELECT gen_random_uuid(), batch_id, product_id, 'DELIVERY_REVERSAL', quantity, balance_after, (now() AT TIME ZONE 'Asia/Colombo')::date, line_id,
       order_number || ' waiting for delivery: its stock is reserved, not taken (T135)', created_by_id
FROM moves;

UPDATE stock_batches b SET remaining_quantity = b.remaining_quantity + r.quantity, updated_at = now()
FROM (
  SELECT l.batch_id, SUM(l.quantity) AS quantity
  FROM delivery_lines l JOIN deliveries d ON d.id = l.delivery_id
  WHERE d.order_number IS NOT NULL AND d.status = 'POSTED' AND d.fulfilment_status = 'PENDING_DELIVERY' AND l.replaced_at IS NULL
  GROUP BY l.batch_id
) r
WHERE b.id = r.batch_id;


-- ---------------------------------------------------------------------------
-- 3. Hand-written guards
-- ---------------------------------------------------------------------------
ALTER TABLE deliveries DROP CONSTRAINT deliveries_delivered_after_order;
ALTER TABLE deliveries
  -- Every order has its order date; a direct invoice has none.
  ADD CONSTRAINT deliveries_order_date CHECK ((order_number IS NULL) = (order_date IS NULL)),
  -- Waiting for delivery: no sale date of its own yet (it is the order date).
  ADD CONSTRAINT deliveries_pending_order_date CHECK (fulfilment_status = 'DELIVERED' OR delivery_date = order_date),
  -- Delivered on or after the order date.
  ADD CONSTRAINT deliveries_delivered_after_order CHECK (delivered_on IS NULL OR order_date IS NULL OR delivered_on >= order_date);

-- The posted-invoice guard (T121), plus: the sale date moves to the delivery
-- day when an order is delivered (T135); the order date changes only through an
-- edit of an order still waiting for delivery.
CREATE OR REPLACE FUNCTION guard_delivery_change() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  delivering boolean;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'deliveries are never deleted (void the invoice instead)'
      USING ERRCODE = 'restrict_violation';
  END IF;
  delivering := OLD.fulfilment_status = 'PENDING_DELIVERY' AND NEW.fulfilment_status = 'DELIVERED' AND NEW.delivery_date = NEW.delivered_on;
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
       OR (NEW.delivery_date IS DISTINCT FROM OLD.delivery_date AND NOT delivering)
       OR NEW.order_date IS DISTINCT FROM OLD.order_date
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
  IF NEW.order_date IS DISTINCT FROM OLD.order_date AND OLD.fulfilment_status = 'DELIVERED' THEN
    RAISE EXCEPTION 'invoice %: a delivered order keeps its order date', OLD.invoice_number
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.status = 'VOIDED' AND NEW.status <> 'VOIDED' THEN
    RAISE EXCEPTION 'invoice % is voided and can''t be reinstated', OLD.invoice_number
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;
