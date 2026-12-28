-- T129: numbering for business balance entries, BAL-YYYY-NNNNNN (same format
-- and yearly reset as every other series, decision D7).
INSERT INTO "document_number_series" ("id", "document_type", "prefix", "reset_policy", "pad_length", "updated_at")
VALUES (gen_random_uuid(), 'BUSINESS_BALANCE_ENTRY', 'BAL', 'YEARLY', 6, now())
ON CONFLICT ("document_type") DO NOTHING;
