-- AlterTable
ALTER TABLE "products" ADD COLUMN     "description" TEXT;

-- AlterTable
ALTER TABLE "shops" ADD COLUMN     "city" TEXT,
ADD COLUMN     "email" TEXT;

-- AlterTable
ALTER TABLE "suppliers" ADD COLUMN     "registration_no" TEXT;

-- CreateIndex
CREATE INDEX "shops_city_idx" ON "shops"("city");

-- ---------------------------------------------------------------------------
-- Hand-written guards (Stage 4)
-- ---------------------------------------------------------------------------
-- SKUs are stored trimmed and upper-case, so the existing UNIQUE index on
-- products.sku is effectively case-insensitive ("soap001" = "SOAP001").
ALTER TABLE products
  ADD CONSTRAINT products_sku_normalized CHECK (sku IS NULL OR (sku <> '' AND sku = upper(btrim(sku))));

-- Optional text fields are stored as NULL rather than empty strings.
ALTER TABLE products  ADD CONSTRAINT products_description_not_blank CHECK (description IS NULL OR btrim(description) <> '');
ALTER TABLE suppliers ADD CONSTRAINT suppliers_registration_no_not_blank CHECK (registration_no IS NULL OR btrim(registration_no) <> '');
ALTER TABLE shops     ADD CONSTRAINT shops_email_not_blank CHECK (email IS NULL OR btrim(email) <> '');
ALTER TABLE shops     ADD CONSTRAINT shops_city_not_blank CHECK (city IS NULL OR btrim(city) <> '');
