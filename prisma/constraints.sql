-- =============================================================================
-- PROPOSED database-level guards (not expressible in schema.prisma).
-- STATUS: APPLIED - included at the end of migration 20261223064551_init.
-- Kept here for reference. Future changes to these guards must go in a NEW
-- migration (prisma migrate dev --create-only, then add the SQL by hand).
--
-- These make the database itself refuse inconsistent financial/stock data,
-- even if application code has a bug.
-- =============================================================================

-- ---------------------------------------------------------------- settings ---
ALTER TABLE business_settings
  ADD CONSTRAINT business_settings_singleton CHECK (id = 1);

ALTER TABLE document_number_series
  ADD CONSTRAINT document_number_series_pad_length CHECK (pad_length BETWEEN 1 AND 12),
  ADD CONSTRAINT document_number_series_prefix_not_blank CHECK (btrim(prefix) <> '');

ALTER TABLE document_number_counters
  ADD CONSTRAINT document_number_counters_last_value CHECK (last_value >= 0);

-- ------------------------------------------------------------- master data ---
ALTER TABLE products
  ADD CONSTRAINT products_name_en_not_blank CHECK (btrim(product_name_en) <> ''),
  ADD CONSTRAINT products_minimum_stock_nonneg CHECK (minimum_stock >= 0);

ALTER TABLE categories         ADD CONSTRAINT categories_name_not_blank CHECK (btrim(name) <> '');
ALTER TABLE units              ADD CONSTRAINT units_name_not_blank CHECK (btrim(name) <> '' AND btrim(symbol) <> '');
ALTER TABLE suppliers          ADD CONSTRAINT suppliers_name_not_blank CHECK (btrim(name) <> '');
ALTER TABLE shops              ADD CONSTRAINT shops_name_not_blank CHECK (btrim(name) <> '');
ALTER TABLE expense_categories ADD CONSTRAINT expense_categories_name_not_blank CHECK (btrim(name) <> '');

-- --------------------------------------------------------------- purchases ---
ALTER TABLE purchases
  ADD CONSTRAINT purchases_amounts CHECK (
    total_amount >= 0 AND paid_amount >= 0 AND adjusted_amount >= 0
    AND paid_amount + adjusted_amount <= total_amount),
  ADD CONSTRAINT purchases_payment_status CHECK (payment_status = CASE
    WHEN paid_amount + adjusted_amount >= total_amount THEN 'PAID'::payment_status
    WHEN paid_amount + adjusted_amount > 0            THEN 'PARTIALLY_PAID'::payment_status
    ELSE 'UNPAID'::payment_status END),
  ADD CONSTRAINT purchases_void_fields CHECK ((status = 'VOIDED') =
    (voided_at IS NOT NULL AND voided_by_id IS NOT NULL AND coalesce(btrim(void_reason), '') <> ''));

ALTER TABLE purchase_lines
  ADD CONSTRAINT purchase_lines_quantity_pos CHECK (quantity > 0),
  ADD CONSTRAINT purchase_lines_prices_nonneg CHECK (unit_cost >= 0 AND recommended_unit_price >= 0),
  ADD CONSTRAINT purchase_lines_line_total CHECK (line_total = round(quantity * unit_cost, 2));

-- ------------------------------------------------------------ stock batches ---
ALTER TABLE stock_batches
  ADD CONSTRAINT stock_batches_quantities CHECK (initial_quantity >= 0 AND remaining_quantity >= 0),
  ADD CONSTRAINT stock_batches_prices_nonneg CHECK (unit_cost >= 0 AND recommended_unit_price >= 0),
  ADD CONSTRAINT stock_batches_pending_is_empty CHECK (
    status <> 'PENDING_RECEIPT' OR (initial_quantity = 0 AND remaining_quantity = 0)),
  ADD CONSTRAINT stock_batches_voided_is_empty CHECK (
    status <> 'VOIDED' OR remaining_quantity = 0);

-- --------------------------------------------------------------------- GRN ---
ALTER TABLE goods_received_notes
  ADD CONSTRAINT grn_confirmed_fields CHECK (
    status = 'DRAFT' OR (grn_number IS NOT NULL AND confirmed_at IS NOT NULL)),
  ADD CONSTRAINT grn_void_fields CHECK ((status = 'VOIDED') =
    (voided_at IS NOT NULL AND voided_by_id IS NOT NULL AND coalesce(btrim(void_reason), '') <> ''));

ALTER TABLE grn_lines
  ADD CONSTRAINT grn_lines_nonneg CHECK (
    quantity_expected > 0 AND quantity_received >= 0 AND quantity_accepted >= 0
    AND quantity_rejected >= 0 AND quantity_damaged >= 0 AND quantity_short >= 0),
  ADD CONSTRAINT grn_lines_received_split CHECK (
    quantity_received = quantity_accepted + quantity_rejected + quantity_damaged),
  ADD CONSTRAINT grn_lines_short CHECK (
    quantity_short = quantity_expected - quantity_received);

-- ----------------------------------------------------- stock adjustments ---
ALTER TABLE stock_adjustments
  ADD CONSTRAINT stock_adjustments_nonzero CHECK (quantity_change <> 0),
  ADD CONSTRAINT stock_adjustments_reason_note CHECK (btrim(reason_note) <> ''),
  ADD CONSTRAINT stock_adjustments_reversal CHECK ((reason = 'REVERSAL') = (reversal_of_id IS NOT NULL));

-- --------------------------------------------------------- stock movements ---
ALTER TABLE stock_movements
  ADD CONSTRAINT stock_movements_nonzero CHECK (quantity_change <> 0),
  ADD CONSTRAINT stock_movements_balance_nonneg CHECK (balance_after >= 0),
  ADD CONSTRAINT stock_movements_one_source CHECK (
    num_nonnulls(grn_line_id, delivery_line_id, stock_adjustment_id) = 1),
  ADD CONSTRAINT stock_movements_type_source CHECK (
       (movement_type = 'GRN_RECEIPT'       AND grn_line_id IS NOT NULL       AND quantity_change > 0)
    OR (movement_type = 'GRN_REVERSAL'      AND grn_line_id IS NOT NULL       AND quantity_change < 0)
    OR (movement_type = 'DELIVERY_OUT'      AND delivery_line_id IS NOT NULL  AND quantity_change < 0)
    OR (movement_type = 'DELIVERY_REVERSAL' AND delivery_line_id IS NOT NULL  AND quantity_change > 0)
    OR (movement_type = 'ADJUSTMENT'        AND stock_adjustment_id IS NOT NULL));

-- -------------------------------------------------------------- deliveries ---
ALTER TABLE deliveries
  ADD CONSTRAINT deliveries_amounts CHECK (
    total_amount >= 0 AND cogs_amount >= 0 AND paid_amount >= 0 AND adjusted_amount >= 0
    AND paid_amount + adjusted_amount <= total_amount),
  ADD CONSTRAINT deliveries_payment_status CHECK (payment_status = CASE
    WHEN paid_amount + adjusted_amount >= total_amount THEN 'PAID'::payment_status
    WHEN paid_amount + adjusted_amount > 0            THEN 'PARTIALLY_PAID'::payment_status
    ELSE 'UNPAID'::payment_status END),
  ADD CONSTRAINT deliveries_void_fields CHECK ((status = 'VOIDED') =
    (voided_at IS NOT NULL AND voided_by_id IS NOT NULL AND coalesce(btrim(void_reason), '') <> ''));

ALTER TABLE delivery_lines
  ADD CONSTRAINT delivery_lines_quantity_pos CHECK (quantity > 0),
  ADD CONSTRAINT delivery_lines_prices_nonneg CHECK (
    unit_cost_snapshot >= 0 AND recommended_unit_price_snapshot >= 0
    AND distributor_unit_price >= 0 AND shop_retail_unit_price >= 0),
  ADD CONSTRAINT delivery_lines_display_name CHECK (btrim(invoice_display_name_snapshot) <> ''),
  ADD CONSTRAINT delivery_lines_line_total CHECK (line_total = round(quantity * distributor_unit_price, 2)),
  ADD CONSTRAINT delivery_lines_line_cost  CHECK (line_cost  = round(quantity * unit_cost_snapshot, 2)),
  ADD CONSTRAINT delivery_lines_shop_profit CHECK (
    shop_potential_profit = round(quantity * (shop_retail_unit_price - distributor_unit_price), 2));

-- ------------------------------------------------- customer payments / AR ---
ALTER TABLE customer_payments
  ADD CONSTRAINT customer_payments_amount_pos CHECK (amount > 0),
  ADD CONSTRAINT customer_payments_void_fields CHECK ((status = 'VOIDED') =
    (voided_at IS NOT NULL AND voided_by_id IS NOT NULL AND coalesce(btrim(void_reason), '') <> ''));

ALTER TABLE customer_payment_allocations
  ADD CONSTRAINT customer_payment_allocations_amount_pos CHECK (amount > 0);

ALTER TABLE invoice_adjustments
  ADD CONSTRAINT invoice_adjustments_amount_pos CHECK (amount > 0),
  ADD CONSTRAINT invoice_adjustments_reason CHECK (btrim(reason) <> ''),
  ADD CONSTRAINT invoice_adjustments_void_fields CHECK ((status = 'VOIDED') =
    (voided_at IS NOT NULL AND voided_by_id IS NOT NULL AND coalesce(btrim(void_reason), '') <> ''));

-- ------------------------------------------------- supplier payments / AP ---
ALTER TABLE supplier_payments
  ADD CONSTRAINT supplier_payments_amount_pos CHECK (amount > 0),
  ADD CONSTRAINT supplier_payments_void_fields CHECK ((status = 'VOIDED') =
    (voided_at IS NOT NULL AND voided_by_id IS NOT NULL AND coalesce(btrim(void_reason), '') <> ''));

ALTER TABLE supplier_payment_allocations
  ADD CONSTRAINT supplier_payment_allocations_amount_pos CHECK (amount > 0);

ALTER TABLE purchase_adjustments
  ADD CONSTRAINT purchase_adjustments_amount_pos CHECK (amount > 0),
  ADD CONSTRAINT purchase_adjustments_reason CHECK (btrim(reason) <> ''),
  ADD CONSTRAINT purchase_adjustments_void_fields CHECK ((status = 'VOIDED') =
    (voided_at IS NOT NULL AND voided_by_id IS NOT NULL AND coalesce(btrim(void_reason), '') <> ''));

-- ---------------------------------------------------------------- expenses ---
ALTER TABLE expenses
  ADD CONSTRAINT expenses_amount_pos CHECK (amount > 0),
  ADD CONSTRAINT expenses_description CHECK (btrim(description) <> ''),
  ADD CONSTRAINT expenses_void_fields CHECK ((status = 'VOIDED') =
    (voided_at IS NOT NULL AND voided_by_id IS NOT NULL AND coalesce(btrim(void_reason), '') <> ''));

-- ---------------------------------------------------------------- cashbook ---
-- entry_type decides direction and exactly which source column is filled.
ALTER TABLE cashbook_entries
  ADD CONSTRAINT cashbook_entries_amount_pos CHECK (amount > 0),
  ADD CONSTRAINT cashbook_entries_source CHECK (
       (entry_type = 'CUSTOMER_PAYMENT' AND direction = 'IN'  AND customer_payment_id IS NOT NULL
          AND num_nonnulls(supplier_payment_id, expense_id, reversal_of_id) = 0)
    OR (entry_type = 'SUPPLIER_PAYMENT' AND direction = 'OUT' AND supplier_payment_id IS NOT NULL
          AND num_nonnulls(customer_payment_id, expense_id, reversal_of_id) = 0)
    OR (entry_type = 'EXPENSE'          AND direction = 'OUT' AND expense_id IS NOT NULL
          AND num_nonnulls(customer_payment_id, supplier_payment_id, reversal_of_id) = 0)
    OR (entry_type = 'REVERSAL'         AND reversal_of_id IS NOT NULL
          AND num_nonnulls(customer_payment_id, supplier_payment_id, expense_id) = 0)
    OR (entry_type IN ('OPENING_BALANCE', 'OWNER_CONTRIBUTION') AND direction = 'IN'
          AND num_nonnulls(customer_payment_id, supplier_payment_id, expense_id, reversal_of_id) = 0
          AND coalesce(btrim(description), '') <> '')
    OR (entry_type = 'OWNER_DRAWING' AND direction = 'OUT'
          AND num_nonnulls(customer_payment_id, supplier_payment_id, expense_id, reversal_of_id) = 0
          AND coalesce(btrim(description), '') <> ''));

-- ------------------------------------------------- append-only ledgers ---
-- Ledger rows are corrected by new reversing rows, never edited or deleted.
CREATE FUNCTION reject_ledger_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only: % is not allowed', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE TRIGGER stock_movements_append_only
  BEFORE UPDATE OR DELETE ON stock_movements
  FOR EACH ROW EXECUTE FUNCTION reject_ledger_change();

CREATE TRIGGER cashbook_entries_append_only
  BEFORE UPDATE OR DELETE ON cashbook_entries
  FOR EACH ROW EXECUTE FUNCTION reject_ledger_change();

CREATE TRIGGER audit_logs_append_only
  BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION reject_ledger_change();
