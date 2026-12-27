-- "Already paid" purchases (T122, owner's request 27 Dec 2026): goods bought
-- and paid for outside the ERP before it was recorded. When a purchase is
-- ordered with this option, one purchase adjustment of this type settles the
-- whole total: the supplier is owed nothing, and no supplier payment, cash
-- movement or cashbook entry is created. Payables keep their one formula
-- (total - paid - adjusted); the integrity rule P2 (adjusted = posted
-- adjustments) holds unchanged.

-- AlterEnum
ALTER TYPE "purchase_adjustment_type" ADD VALUE 'PAID_BEFORE_SYSTEM';
