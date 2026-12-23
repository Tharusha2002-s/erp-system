-- CreateEnum
CREATE TYPE "record_status" AS ENUM ('POSTED', 'VOIDED');

-- CreateEnum
CREATE TYPE "grn_status" AS ENUM ('DRAFT', 'CONFIRMED', 'VOIDED');

-- CreateEnum
CREATE TYPE "payment_status" AS ENUM ('UNPAID', 'PARTIALLY_PAID', 'PAID');

-- CreateEnum
CREATE TYPE "payment_method" AS ENUM ('CASH', 'BANK_TRANSFER', 'CARD', 'CHEQUE', 'OTHER');

-- CreateEnum
CREATE TYPE "batch_status" AS ENUM ('PENDING_RECEIPT', 'ACTIVE', 'VOIDED');

-- CreateEnum
CREATE TYPE "stock_movement_type" AS ENUM ('GRN_RECEIPT', 'GRN_REVERSAL', 'DELIVERY_OUT', 'DELIVERY_REVERSAL', 'ADJUSTMENT');

-- CreateEnum
CREATE TYPE "stock_adjustment_reason" AS ENUM ('DAMAGED', 'EXPIRED', 'LOST_OR_STOLEN', 'COUNT_CORRECTION', 'RETURNED_TO_SUPPLIER', 'REVERSAL', 'OTHER');

-- CreateEnum
CREATE TYPE "invoice_adjustment_type" AS ENUM ('DISCOUNT', 'BAD_DEBT_WRITE_OFF', 'RETURN_CREDIT', 'OTHER');

-- CreateEnum
CREATE TYPE "purchase_adjustment_type" AS ENUM ('GRN_SHORTAGE', 'GRN_REJECTION', 'SUPPLIER_DISCOUNT', 'RETURN_TO_SUPPLIER', 'OTHER');

-- CreateEnum
CREATE TYPE "cash_direction" AS ENUM ('IN', 'OUT');

-- CreateEnum
CREATE TYPE "cashbook_entry_type" AS ENUM ('CUSTOMER_PAYMENT', 'SUPPLIER_PAYMENT', 'EXPENSE', 'OPENING_BALANCE', 'OWNER_CONTRIBUTION', 'OWNER_DRAWING', 'REVERSAL');

-- CreateEnum
CREATE TYPE "document_type" AS ENUM ('PURCHASE', 'GRN', 'BATCH', 'INVOICE', 'CUSTOMER_RECEIPT', 'SUPPLIER_PAYMENT', 'EXPENSE', 'STOCK_ADJUSTMENT');

-- CreateEnum
CREATE TYPE "number_reset_policy" AS ENUM ('NEVER', 'YEARLY', 'MONTHLY');

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "password_hash" TEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "last_login_at" TIMESTAMPTZ(6),
    "password_changed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sessions" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "token_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "last_used_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revoked_at" TIMESTAMPTZ(6),
    "ip_address" TEXT,
    "user_agent" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "login_attempts" (
    "id" UUID NOT NULL,
    "identifier" TEXT NOT NULL,
    "ip_address" TEXT,
    "succeeded" BOOLEAN NOT NULL,
    "attempted_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "login_attempts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "business_settings" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "business_name" TEXT NOT NULL,
    "address_line" TEXT,
    "phone" TEXT,
    "email" TEXT,
    "registration_no" TEXT,
    "currency_code" CHAR(3) NOT NULL DEFAULT 'LKR',
    "timezone" TEXT NOT NULL DEFAULT 'Asia/Colombo',
    "logo_url" TEXT,
    "logo_public_id" TEXT,
    "invoice_footer_note" TEXT,
    "show_shop_profit_on_invoice" BOOLEAN NOT NULL DEFAULT true,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "business_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "document_number_series" (
    "id" UUID NOT NULL,
    "document_type" "document_type" NOT NULL,
    "prefix" TEXT NOT NULL,
    "reset_policy" "number_reset_policy" NOT NULL DEFAULT 'YEARLY',
    "pad_length" INTEGER NOT NULL DEFAULT 6,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "document_number_series_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "document_number_counters" (
    "id" UUID NOT NULL,
    "series_id" UUID NOT NULL,
    "period_key" TEXT NOT NULL,
    "last_value" INTEGER NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "document_number_counters_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "categories" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "units" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "symbol" TEXT NOT NULL,
    "allows_decimal" BOOLEAN NOT NULL DEFAULT false,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "units_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "products" (
    "id" UUID NOT NULL,
    "product_name_en" TEXT NOT NULL,
    "product_name_si" TEXT,
    "sku" TEXT,
    "category_id" UUID,
    "unit_id" UUID NOT NULL,
    "minimum_stock" DECIMAL(14,3) NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "image_url" TEXT,
    "cloudinary_public_id" TEXT,
    "image_width" INTEGER,
    "image_height" INTEGER,
    "image_format" TEXT,
    "image_bytes" INTEGER,
    "image_updated_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "products_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "suppliers" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "contact_person" TEXT,
    "phone" TEXT,
    "email" TEXT,
    "address" TEXT,
    "notes" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "suppliers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "shops" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "owner_name" TEXT,
    "phone" TEXT,
    "address" TEXT,
    "notes" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "shops_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "purchases" (
    "id" UUID NOT NULL,
    "purchase_number" TEXT NOT NULL,
    "supplier_id" UUID NOT NULL,
    "purchase_date" DATE NOT NULL,
    "supplier_invoice_ref" TEXT,
    "notes" TEXT,
    "total_amount" DECIMAL(14,2) NOT NULL,
    "paid_amount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "adjusted_amount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "payment_status" "payment_status" NOT NULL DEFAULT 'UNPAID',
    "status" "record_status" NOT NULL DEFAULT 'POSTED',
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "voided_at" TIMESTAMPTZ(6),
    "voided_by_id" UUID,
    "void_reason" TEXT,

    CONSTRAINT "purchases_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "purchase_lines" (
    "id" UUID NOT NULL,
    "purchase_id" UUID NOT NULL,
    "line_no" INTEGER NOT NULL,
    "product_id" UUID NOT NULL,
    "quantity" DECIMAL(14,3) NOT NULL,
    "unit_cost" DECIMAL(14,4) NOT NULL,
    "recommended_unit_price" DECIMAL(14,2) NOT NULL,
    "line_total" DECIMAL(14,2) NOT NULL,
    "product_name_en_snapshot" TEXT NOT NULL,
    "product_name_si_snapshot" TEXT,
    "sku_snapshot" TEXT,
    "unit_name_snapshot" TEXT NOT NULL,

    CONSTRAINT "purchase_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_batches" (
    "id" UUID NOT NULL,
    "batch_number" TEXT NOT NULL,
    "purchase_line_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "supplier_id" UUID NOT NULL,
    "unit_cost" DECIMAL(14,4) NOT NULL,
    "recommended_unit_price" DECIMAL(14,2) NOT NULL,
    "initial_quantity" DECIMAL(14,3) NOT NULL DEFAULT 0,
    "remaining_quantity" DECIMAL(14,3) NOT NULL DEFAULT 0,
    "status" "batch_status" NOT NULL DEFAULT 'PENDING_RECEIPT',
    "first_received_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "stock_batches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "goods_received_notes" (
    "id" UUID NOT NULL,
    "grn_number" TEXT,
    "purchase_id" UUID NOT NULL,
    "supplier_id" UUID NOT NULL,
    "received_at" TIMESTAMPTZ(6) NOT NULL,
    "received_by_id" UUID NOT NULL,
    "status" "grn_status" NOT NULL DEFAULT 'DRAFT',
    "notes" TEXT,
    "confirmed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "voided_at" TIMESTAMPTZ(6),
    "voided_by_id" UUID,
    "void_reason" TEXT,

    CONSTRAINT "goods_received_notes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "grn_lines" (
    "id" UUID NOT NULL,
    "grn_id" UUID NOT NULL,
    "line_no" INTEGER NOT NULL,
    "purchase_line_id" UUID NOT NULL,
    "batch_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "product_name_en_snapshot" TEXT NOT NULL,
    "product_name_si_snapshot" TEXT,
    "sku_snapshot" TEXT,
    "unit_name_snapshot" TEXT NOT NULL,
    "quantity_expected" DECIMAL(14,3) NOT NULL,
    "quantity_received" DECIMAL(14,3) NOT NULL,
    "quantity_accepted" DECIMAL(14,3) NOT NULL,
    "quantity_rejected" DECIMAL(14,3) NOT NULL DEFAULT 0,
    "quantity_damaged" DECIMAL(14,3) NOT NULL DEFAULT 0,
    "quantity_short" DECIMAL(14,3) NOT NULL DEFAULT 0,
    "discrepancy_note" TEXT,

    CONSTRAINT "grn_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_adjustments" (
    "id" UUID NOT NULL,
    "adjustment_number" TEXT NOT NULL,
    "batch_id" UUID NOT NULL,
    "adjustment_date" DATE NOT NULL,
    "quantity_change" DECIMAL(14,3) NOT NULL,
    "reason" "stock_adjustment_reason" NOT NULL,
    "reason_note" TEXT NOT NULL,
    "reversal_of_id" UUID,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_adjustments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_movements" (
    "id" UUID NOT NULL,
    "batch_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "movement_type" "stock_movement_type" NOT NULL,
    "quantity_change" DECIMAL(14,3) NOT NULL,
    "balance_after" DECIMAL(14,3) NOT NULL,
    "movement_date" DATE NOT NULL,
    "grn_line_id" UUID,
    "delivery_line_id" UUID,
    "stock_adjustment_id" UUID,
    "reason" TEXT,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_movements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "deliveries" (
    "id" UUID NOT NULL,
    "invoice_number" TEXT NOT NULL,
    "shop_id" UUID NOT NULL,
    "delivery_date" DATE NOT NULL,
    "status" "record_status" NOT NULL DEFAULT 'POSTED',
    "shop_name_snapshot" TEXT NOT NULL,
    "shop_owner_name_snapshot" TEXT,
    "shop_phone_snapshot" TEXT,
    "shop_address_snapshot" TEXT,
    "total_amount" DECIMAL(14,2) NOT NULL,
    "shop_potential_profit" DECIMAL(14,2) NOT NULL,
    "cogs_amount" DECIMAL(14,2) NOT NULL,
    "paid_amount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "adjusted_amount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "payment_status" "payment_status" NOT NULL DEFAULT 'UNPAID',
    "invoice_note" TEXT,
    "internal_notes" TEXT,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "voided_at" TIMESTAMPTZ(6),
    "voided_by_id" UUID,
    "void_reason" TEXT,

    CONSTRAINT "deliveries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "delivery_lines" (
    "id" UUID NOT NULL,
    "delivery_id" UUID NOT NULL,
    "line_no" INTEGER NOT NULL,
    "product_id" UUID NOT NULL,
    "batch_id" UUID NOT NULL,
    "quantity" DECIMAL(14,3) NOT NULL,
    "product_name_en_snapshot" TEXT NOT NULL,
    "product_name_si_snapshot" TEXT,
    "invoice_display_name_snapshot" TEXT NOT NULL,
    "sku_snapshot" TEXT,
    "unit_name_snapshot" TEXT NOT NULL,
    "unit_cost_snapshot" DECIMAL(14,4) NOT NULL,
    "recommended_unit_price_snapshot" DECIMAL(14,2) NOT NULL,
    "distributor_unit_price" DECIMAL(14,2) NOT NULL,
    "shop_retail_unit_price" DECIMAL(14,2) NOT NULL,
    "line_total" DECIMAL(14,2) NOT NULL,
    "line_cost" DECIMAL(14,2) NOT NULL,
    "shop_potential_profit" DECIMAL(14,2) NOT NULL,

    CONSTRAINT "delivery_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customer_payments" (
    "id" UUID NOT NULL,
    "receipt_number" TEXT NOT NULL,
    "shop_id" UUID NOT NULL,
    "payment_date" DATE NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "method" "payment_method" NOT NULL,
    "reference" TEXT,
    "notes" TEXT,
    "status" "record_status" NOT NULL DEFAULT 'POSTED',
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "voided_at" TIMESTAMPTZ(6),
    "voided_by_id" UUID,
    "void_reason" TEXT,

    CONSTRAINT "customer_payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customer_payment_allocations" (
    "id" UUID NOT NULL,
    "payment_id" UUID NOT NULL,
    "delivery_id" UUID NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,

    CONSTRAINT "customer_payment_allocations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invoice_adjustments" (
    "id" UUID NOT NULL,
    "delivery_id" UUID NOT NULL,
    "adjustment_date" DATE NOT NULL,
    "type" "invoice_adjustment_type" NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "reason" TEXT NOT NULL,
    "status" "record_status" NOT NULL DEFAULT 'POSTED',
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "voided_at" TIMESTAMPTZ(6),
    "voided_by_id" UUID,
    "void_reason" TEXT,

    CONSTRAINT "invoice_adjustments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "supplier_payments" (
    "id" UUID NOT NULL,
    "payment_number" TEXT NOT NULL,
    "supplier_id" UUID NOT NULL,
    "payment_date" DATE NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "method" "payment_method" NOT NULL,
    "reference" TEXT,
    "notes" TEXT,
    "status" "record_status" NOT NULL DEFAULT 'POSTED',
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "voided_at" TIMESTAMPTZ(6),
    "voided_by_id" UUID,
    "void_reason" TEXT,

    CONSTRAINT "supplier_payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "supplier_payment_allocations" (
    "id" UUID NOT NULL,
    "supplier_payment_id" UUID NOT NULL,
    "purchase_id" UUID NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,

    CONSTRAINT "supplier_payment_allocations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "purchase_adjustments" (
    "id" UUID NOT NULL,
    "purchase_id" UUID NOT NULL,
    "grn_id" UUID,
    "adjustment_date" DATE NOT NULL,
    "type" "purchase_adjustment_type" NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "reason" TEXT NOT NULL,
    "status" "record_status" NOT NULL DEFAULT 'POSTED',
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "voided_at" TIMESTAMPTZ(6),
    "voided_by_id" UUID,
    "void_reason" TEXT,

    CONSTRAINT "purchase_adjustments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "expense_categories" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "expense_categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "expenses" (
    "id" UUID NOT NULL,
    "expense_number" TEXT NOT NULL,
    "category_id" UUID NOT NULL,
    "expense_date" DATE NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "method" "payment_method" NOT NULL,
    "payee" TEXT,
    "description" TEXT NOT NULL,
    "reference" TEXT,
    "status" "record_status" NOT NULL DEFAULT 'POSTED',
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "voided_at" TIMESTAMPTZ(6),
    "voided_by_id" UUID,
    "void_reason" TEXT,

    CONSTRAINT "expenses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cashbook_entries" (
    "id" UUID NOT NULL,
    "entry_date" DATE NOT NULL,
    "direction" "cash_direction" NOT NULL,
    "entry_type" "cashbook_entry_type" NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "method" "payment_method" NOT NULL,
    "description" TEXT,
    "customer_payment_id" UUID,
    "supplier_payment_id" UUID,
    "expense_id" UUID,
    "reversal_of_id" UUID,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "cashbook_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_logs" (
    "id" UUID NOT NULL,
    "occurred_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actor_id" UUID,
    "action" TEXT NOT NULL,
    "entity_type" TEXT NOT NULL,
    "entity_id" TEXT NOT NULL,
    "reason" TEXT,
    "before" JSONB,
    "after" JSONB,
    "ip_address" TEXT,
    "user_agent" TEXT,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "sessions_token_hash_key" ON "sessions"("token_hash");

-- CreateIndex
CREATE INDEX "sessions_user_id_idx" ON "sessions"("user_id");

-- CreateIndex
CREATE INDEX "sessions_expires_at_idx" ON "sessions"("expires_at");

-- CreateIndex
CREATE INDEX "login_attempts_identifier_attempted_at_idx" ON "login_attempts"("identifier", "attempted_at");

-- CreateIndex
CREATE INDEX "login_attempts_ip_address_attempted_at_idx" ON "login_attempts"("ip_address", "attempted_at");

-- CreateIndex
CREATE UNIQUE INDEX "document_number_series_document_type_key" ON "document_number_series"("document_type");

-- CreateIndex
CREATE UNIQUE INDEX "document_number_counters_series_id_period_key_key" ON "document_number_counters"("series_id", "period_key");

-- CreateIndex
CREATE UNIQUE INDEX "categories_name_key" ON "categories"("name");

-- CreateIndex
CREATE UNIQUE INDEX "units_name_key" ON "units"("name");

-- CreateIndex
CREATE UNIQUE INDEX "units_symbol_key" ON "units"("symbol");

-- CreateIndex
CREATE UNIQUE INDEX "products_sku_key" ON "products"("sku");

-- CreateIndex
CREATE INDEX "products_product_name_en_idx" ON "products"("product_name_en");

-- CreateIndex
CREATE INDEX "products_product_name_si_idx" ON "products"("product_name_si");

-- CreateIndex
CREATE INDEX "products_category_id_idx" ON "products"("category_id");

-- CreateIndex
CREATE INDEX "products_unit_id_idx" ON "products"("unit_id");

-- CreateIndex
CREATE INDEX "suppliers_name_idx" ON "suppliers"("name");

-- CreateIndex
CREATE INDEX "shops_name_idx" ON "shops"("name");

-- CreateIndex
CREATE UNIQUE INDEX "purchases_purchase_number_key" ON "purchases"("purchase_number");

-- CreateIndex
CREATE INDEX "purchases_supplier_id_purchase_date_idx" ON "purchases"("supplier_id", "purchase_date");

-- CreateIndex
CREATE INDEX "purchases_purchase_date_idx" ON "purchases"("purchase_date");

-- CreateIndex
CREATE INDEX "purchases_payment_status_idx" ON "purchases"("payment_status");

-- CreateIndex
CREATE INDEX "purchase_lines_product_id_idx" ON "purchase_lines"("product_id");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_lines_purchase_id_line_no_key" ON "purchase_lines"("purchase_id", "line_no");

-- CreateIndex
CREATE UNIQUE INDEX "stock_batches_batch_number_key" ON "stock_batches"("batch_number");

-- CreateIndex
CREATE UNIQUE INDEX "stock_batches_purchase_line_id_key" ON "stock_batches"("purchase_line_id");

-- CreateIndex
CREATE INDEX "stock_batches_product_id_status_idx" ON "stock_batches"("product_id", "status");

-- CreateIndex
CREATE INDEX "stock_batches_supplier_id_idx" ON "stock_batches"("supplier_id");

-- CreateIndex
CREATE UNIQUE INDEX "goods_received_notes_grn_number_key" ON "goods_received_notes"("grn_number");

-- CreateIndex
CREATE INDEX "goods_received_notes_purchase_id_idx" ON "goods_received_notes"("purchase_id");

-- CreateIndex
CREATE INDEX "goods_received_notes_supplier_id_received_at_idx" ON "goods_received_notes"("supplier_id", "received_at");

-- CreateIndex
CREATE INDEX "goods_received_notes_status_idx" ON "goods_received_notes"("status");

-- CreateIndex
CREATE INDEX "grn_lines_batch_id_idx" ON "grn_lines"("batch_id");

-- CreateIndex
CREATE INDEX "grn_lines_purchase_line_id_idx" ON "grn_lines"("purchase_line_id");

-- CreateIndex
CREATE UNIQUE INDEX "grn_lines_grn_id_line_no_key" ON "grn_lines"("grn_id", "line_no");

-- CreateIndex
CREATE UNIQUE INDEX "grn_lines_grn_id_purchase_line_id_key" ON "grn_lines"("grn_id", "purchase_line_id");

-- CreateIndex
CREATE UNIQUE INDEX "stock_adjustments_adjustment_number_key" ON "stock_adjustments"("adjustment_number");

-- CreateIndex
CREATE UNIQUE INDEX "stock_adjustments_reversal_of_id_key" ON "stock_adjustments"("reversal_of_id");

-- CreateIndex
CREATE INDEX "stock_adjustments_batch_id_idx" ON "stock_adjustments"("batch_id");

-- CreateIndex
CREATE INDEX "stock_adjustments_adjustment_date_idx" ON "stock_adjustments"("adjustment_date");

-- CreateIndex
CREATE INDEX "stock_movements_batch_id_created_at_idx" ON "stock_movements"("batch_id", "created_at");

-- CreateIndex
CREATE INDEX "stock_movements_product_id_movement_date_idx" ON "stock_movements"("product_id", "movement_date");

-- CreateIndex
CREATE INDEX "stock_movements_movement_date_idx" ON "stock_movements"("movement_date");

-- CreateIndex
CREATE UNIQUE INDEX "stock_movements_grn_line_id_movement_type_key" ON "stock_movements"("grn_line_id", "movement_type");

-- CreateIndex
CREATE UNIQUE INDEX "stock_movements_delivery_line_id_movement_type_key" ON "stock_movements"("delivery_line_id", "movement_type");

-- CreateIndex
CREATE UNIQUE INDEX "stock_movements_stock_adjustment_id_movement_type_key" ON "stock_movements"("stock_adjustment_id", "movement_type");

-- CreateIndex
CREATE UNIQUE INDEX "deliveries_invoice_number_key" ON "deliveries"("invoice_number");

-- CreateIndex
CREATE INDEX "deliveries_shop_id_delivery_date_idx" ON "deliveries"("shop_id", "delivery_date");

-- CreateIndex
CREATE INDEX "deliveries_delivery_date_idx" ON "deliveries"("delivery_date");

-- CreateIndex
CREATE INDEX "deliveries_payment_status_idx" ON "deliveries"("payment_status");

-- CreateIndex
CREATE INDEX "deliveries_status_idx" ON "deliveries"("status");

-- CreateIndex
CREATE INDEX "delivery_lines_product_id_idx" ON "delivery_lines"("product_id");

-- CreateIndex
CREATE INDEX "delivery_lines_batch_id_idx" ON "delivery_lines"("batch_id");

-- CreateIndex
CREATE UNIQUE INDEX "delivery_lines_delivery_id_line_no_key" ON "delivery_lines"("delivery_id", "line_no");

-- CreateIndex
CREATE UNIQUE INDEX "customer_payments_receipt_number_key" ON "customer_payments"("receipt_number");

-- CreateIndex
CREATE INDEX "customer_payments_shop_id_payment_date_idx" ON "customer_payments"("shop_id", "payment_date");

-- CreateIndex
CREATE INDEX "customer_payments_payment_date_idx" ON "customer_payments"("payment_date");

-- CreateIndex
CREATE INDEX "customer_payment_allocations_delivery_id_idx" ON "customer_payment_allocations"("delivery_id");

-- CreateIndex
CREATE UNIQUE INDEX "customer_payment_allocations_payment_id_delivery_id_key" ON "customer_payment_allocations"("payment_id", "delivery_id");

-- CreateIndex
CREATE INDEX "invoice_adjustments_delivery_id_idx" ON "invoice_adjustments"("delivery_id");

-- CreateIndex
CREATE INDEX "invoice_adjustments_adjustment_date_idx" ON "invoice_adjustments"("adjustment_date");

-- CreateIndex
CREATE UNIQUE INDEX "supplier_payments_payment_number_key" ON "supplier_payments"("payment_number");

-- CreateIndex
CREATE INDEX "supplier_payments_supplier_id_payment_date_idx" ON "supplier_payments"("supplier_id", "payment_date");

-- CreateIndex
CREATE INDEX "supplier_payments_payment_date_idx" ON "supplier_payments"("payment_date");

-- CreateIndex
CREATE INDEX "supplier_payment_allocations_purchase_id_idx" ON "supplier_payment_allocations"("purchase_id");

-- CreateIndex
CREATE UNIQUE INDEX "supplier_payment_allocations_supplier_payment_id_purchase_i_key" ON "supplier_payment_allocations"("supplier_payment_id", "purchase_id");

-- CreateIndex
CREATE INDEX "purchase_adjustments_purchase_id_idx" ON "purchase_adjustments"("purchase_id");

-- CreateIndex
CREATE INDEX "purchase_adjustments_grn_id_idx" ON "purchase_adjustments"("grn_id");

-- CreateIndex
CREATE INDEX "purchase_adjustments_adjustment_date_idx" ON "purchase_adjustments"("adjustment_date");

-- CreateIndex
CREATE UNIQUE INDEX "expense_categories_name_key" ON "expense_categories"("name");

-- CreateIndex
CREATE UNIQUE INDEX "expenses_expense_number_key" ON "expenses"("expense_number");

-- CreateIndex
CREATE INDEX "expenses_category_id_expense_date_idx" ON "expenses"("category_id", "expense_date");

-- CreateIndex
CREATE INDEX "expenses_expense_date_idx" ON "expenses"("expense_date");

-- CreateIndex
CREATE UNIQUE INDEX "cashbook_entries_customer_payment_id_key" ON "cashbook_entries"("customer_payment_id");

-- CreateIndex
CREATE UNIQUE INDEX "cashbook_entries_supplier_payment_id_key" ON "cashbook_entries"("supplier_payment_id");

-- CreateIndex
CREATE UNIQUE INDEX "cashbook_entries_expense_id_key" ON "cashbook_entries"("expense_id");

-- CreateIndex
CREATE UNIQUE INDEX "cashbook_entries_reversal_of_id_key" ON "cashbook_entries"("reversal_of_id");

-- CreateIndex
CREATE INDEX "cashbook_entries_entry_date_idx" ON "cashbook_entries"("entry_date");

-- CreateIndex
CREATE INDEX "cashbook_entries_entry_type_entry_date_idx" ON "cashbook_entries"("entry_type", "entry_date");

-- CreateIndex
CREATE INDEX "audit_logs_entity_type_entity_id_idx" ON "audit_logs"("entity_type", "entity_id");

-- CreateIndex
CREATE INDEX "audit_logs_occurred_at_idx" ON "audit_logs"("occurred_at");

-- CreateIndex
CREATE INDEX "audit_logs_actor_id_occurred_at_idx" ON "audit_logs"("actor_id", "occurred_at");

-- AddForeignKey
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_number_counters" ADD CONSTRAINT "document_number_counters_series_id_fkey" FOREIGN KEY ("series_id") REFERENCES "document_number_series"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "products" ADD CONSTRAINT "products_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "products" ADD CONSTRAINT "products_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchases" ADD CONSTRAINT "purchases_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchases" ADD CONSTRAINT "purchases_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchases" ADD CONSTRAINT "purchases_voided_by_id_fkey" FOREIGN KEY ("voided_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_lines" ADD CONSTRAINT "purchase_lines_purchase_id_fkey" FOREIGN KEY ("purchase_id") REFERENCES "purchases"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_lines" ADD CONSTRAINT "purchase_lines_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_batches" ADD CONSTRAINT "stock_batches_purchase_line_id_fkey" FOREIGN KEY ("purchase_line_id") REFERENCES "purchase_lines"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_batches" ADD CONSTRAINT "stock_batches_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_batches" ADD CONSTRAINT "stock_batches_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "goods_received_notes" ADD CONSTRAINT "goods_received_notes_purchase_id_fkey" FOREIGN KEY ("purchase_id") REFERENCES "purchases"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "goods_received_notes" ADD CONSTRAINT "goods_received_notes_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "goods_received_notes" ADD CONSTRAINT "goods_received_notes_received_by_id_fkey" FOREIGN KEY ("received_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "goods_received_notes" ADD CONSTRAINT "goods_received_notes_voided_by_id_fkey" FOREIGN KEY ("voided_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "grn_lines" ADD CONSTRAINT "grn_lines_grn_id_fkey" FOREIGN KEY ("grn_id") REFERENCES "goods_received_notes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "grn_lines" ADD CONSTRAINT "grn_lines_purchase_line_id_fkey" FOREIGN KEY ("purchase_line_id") REFERENCES "purchase_lines"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "grn_lines" ADD CONSTRAINT "grn_lines_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "stock_batches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "grn_lines" ADD CONSTRAINT "grn_lines_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_adjustments" ADD CONSTRAINT "stock_adjustments_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "stock_batches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_adjustments" ADD CONSTRAINT "stock_adjustments_reversal_of_id_fkey" FOREIGN KEY ("reversal_of_id") REFERENCES "stock_adjustments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_adjustments" ADD CONSTRAINT "stock_adjustments_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "stock_batches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_grn_line_id_fkey" FOREIGN KEY ("grn_line_id") REFERENCES "grn_lines"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_delivery_line_id_fkey" FOREIGN KEY ("delivery_line_id") REFERENCES "delivery_lines"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_stock_adjustment_id_fkey" FOREIGN KEY ("stock_adjustment_id") REFERENCES "stock_adjustments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "deliveries" ADD CONSTRAINT "deliveries_shop_id_fkey" FOREIGN KEY ("shop_id") REFERENCES "shops"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "deliveries" ADD CONSTRAINT "deliveries_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "deliveries" ADD CONSTRAINT "deliveries_voided_by_id_fkey" FOREIGN KEY ("voided_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delivery_lines" ADD CONSTRAINT "delivery_lines_delivery_id_fkey" FOREIGN KEY ("delivery_id") REFERENCES "deliveries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delivery_lines" ADD CONSTRAINT "delivery_lines_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delivery_lines" ADD CONSTRAINT "delivery_lines_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "stock_batches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_payments" ADD CONSTRAINT "customer_payments_shop_id_fkey" FOREIGN KEY ("shop_id") REFERENCES "shops"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_payments" ADD CONSTRAINT "customer_payments_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_payments" ADD CONSTRAINT "customer_payments_voided_by_id_fkey" FOREIGN KEY ("voided_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_payment_allocations" ADD CONSTRAINT "customer_payment_allocations_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "customer_payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_payment_allocations" ADD CONSTRAINT "customer_payment_allocations_delivery_id_fkey" FOREIGN KEY ("delivery_id") REFERENCES "deliveries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_adjustments" ADD CONSTRAINT "invoice_adjustments_delivery_id_fkey" FOREIGN KEY ("delivery_id") REFERENCES "deliveries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_adjustments" ADD CONSTRAINT "invoice_adjustments_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_adjustments" ADD CONSTRAINT "invoice_adjustments_voided_by_id_fkey" FOREIGN KEY ("voided_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_payments" ADD CONSTRAINT "supplier_payments_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_payments" ADD CONSTRAINT "supplier_payments_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_payments" ADD CONSTRAINT "supplier_payments_voided_by_id_fkey" FOREIGN KEY ("voided_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_payment_allocations" ADD CONSTRAINT "supplier_payment_allocations_supplier_payment_id_fkey" FOREIGN KEY ("supplier_payment_id") REFERENCES "supplier_payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_payment_allocations" ADD CONSTRAINT "supplier_payment_allocations_purchase_id_fkey" FOREIGN KEY ("purchase_id") REFERENCES "purchases"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_adjustments" ADD CONSTRAINT "purchase_adjustments_purchase_id_fkey" FOREIGN KEY ("purchase_id") REFERENCES "purchases"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_adjustments" ADD CONSTRAINT "purchase_adjustments_grn_id_fkey" FOREIGN KEY ("grn_id") REFERENCES "goods_received_notes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_adjustments" ADD CONSTRAINT "purchase_adjustments_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_adjustments" ADD CONSTRAINT "purchase_adjustments_voided_by_id_fkey" FOREIGN KEY ("voided_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "expense_categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_voided_by_id_fkey" FOREIGN KEY ("voided_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cashbook_entries" ADD CONSTRAINT "cashbook_entries_customer_payment_id_fkey" FOREIGN KEY ("customer_payment_id") REFERENCES "customer_payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cashbook_entries" ADD CONSTRAINT "cashbook_entries_supplier_payment_id_fkey" FOREIGN KEY ("supplier_payment_id") REFERENCES "supplier_payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cashbook_entries" ADD CONSTRAINT "cashbook_entries_expense_id_fkey" FOREIGN KEY ("expense_id") REFERENCES "expenses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cashbook_entries" ADD CONSTRAINT "cashbook_entries_reversal_of_id_fkey" FOREIGN KEY ("reversal_of_id") REFERENCES "cashbook_entries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cashbook_entries" ADD CONSTRAINT "cashbook_entries_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- =============================================================================
-- PROPOSED database-level guards (not expressible in schema.prisma).
-- STATUS: PROPOSED - to be appended to the first migration after approval
-- (prisma migrate dev --create-only, paste this at the end, then apply).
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
