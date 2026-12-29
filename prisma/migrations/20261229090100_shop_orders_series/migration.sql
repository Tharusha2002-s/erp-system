-- T132: numbering for shop orders, ORD-YYYY-NNNNNN (same format and yearly
-- reset as every other series, decision D7).
INSERT INTO "document_number_series" ("id", "document_type", "prefix", "reset_policy", "pad_length", "updated_at")
VALUES (gen_random_uuid(), 'SHOP_ORDER', 'ORD', 'YEARLY', 6, now())
ON CONFLICT ("document_type") DO NOTHING;
