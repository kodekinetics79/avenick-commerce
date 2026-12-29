-- Refund receivables netted out of a payout, so its amount can be reconciled with its lines.
ALTER TABLE "SellerPayout" ADD COLUMN "receivableDeducted" DECIMAL(12,2) NOT NULL DEFAULT 0;
