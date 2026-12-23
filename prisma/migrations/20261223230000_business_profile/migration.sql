-- Business profile for printed receipts: who signs, and the thermal paper width.
ALTER TABLE "business_settings" ADD COLUMN "signatory_name" TEXT,
ADD COLUMN "signatory_title" TEXT,
ADD COLUMN "receipt_paper_mm" INTEGER NOT NULL DEFAULT 80;

ALTER TABLE business_settings
  ADD CONSTRAINT business_settings_receipt_paper CHECK (receipt_paper_mm IN (58, 80)),
  ADD CONSTRAINT business_settings_name CHECK (btrim(business_name) <> '');
