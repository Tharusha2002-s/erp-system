-- T124: numbering for supplier opening balances, SOB-YYYY-NNNNNN (same format
-- and yearly reset as every other series, decision D7).
INSERT INTO "document_number_series" ("id", "document_type", "prefix", "reset_policy", "pad_length", "updated_at")
VALUES (gen_random_uuid(), 'SUPPLIER_OPENING_BALANCE', 'SOB', 'YEARLY', 6, now())
ON CONFLICT ("document_type") DO NOTHING;

-- A shop's opening balance only ever adds to what the shop owes.
ALTER TABLE shop_balance_adjustments
  ADD CONSTRAINT shop_adjustments_opening_increase CHECK (type <> 'OPENING_BALANCE' OR direction = 'INCREASE');
