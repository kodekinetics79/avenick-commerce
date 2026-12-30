-- Additive. Set when the seller marks returned goods received and says they can
-- be sold again; only then does confirming the refund put the units back.
-- Returns already RECEIVED keep false, so they are never restocked automatically.
ALTER TABLE "ReturnRequest" ADD COLUMN "resaleable" BOOLEAN NOT NULL DEFAULT false;
