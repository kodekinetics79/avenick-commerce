-- Expand only: legacy and quote-sourced rows retain NULL identities.
-- Application rollback is safe with these columns retained. Do not remove keys
-- on rollback: doing so destroys retry history. No legacy data is rewritten.
BEGIN;
SET LOCAL lock_timeout = '5s';
ALTER TABLE "RFQRequest"
  ADD COLUMN "buyerCreationKey" TEXT,
  ADD COLUMN "requestFingerprint" TEXT;
ALTER TABLE "RFQRequest" DROP CONSTRAINT "RFQRequest_personal_scope_check";
ALTER TABLE "RFQRequest" ADD CONSTRAINT "RFQRequest_personal_scope_check" CHECK (
  (NOT "isPersonal" OR ("companyId" IS NULL AND "creationKey" IS NULL AND "sellerId" IS NULL))
  AND ("buyerCreationKey" IS NULL OR "isPersonal")
);
ALTER TABLE "RFQRequest" ADD CONSTRAINT "RFQRequest_buyer_creation_identity_check" CHECK (
  ("buyerCreationKey" IS NULL AND "requestFingerprint" IS NULL)
  OR ("buyerCreationKey" IS NOT NULL AND char_length(btrim("buyerCreationKey")) BETWEEN 1 AND 200
    AND char_length("buyerCreationKey") <= 200 AND "requestFingerprint" IS NOT NULL
    AND "requestFingerprint" ~ '^[a-f0-9]{64}$')
);
CREATE UNIQUE INDEX "RFQRequest_buyerId_buyerCreationKey_key" ON "RFQRequest"("buyerId", "buyerCreationKey");
ALTER TABLE "PurchaseOrder" ADD COLUMN "creationKey" TEXT, ADD COLUMN "requestFingerprint" TEXT;
ALTER TABLE "PurchaseOrder" ADD CONSTRAINT "PurchaseOrder_creation_identity_check" CHECK (
  ("creationKey" IS NULL AND "requestFingerprint" IS NULL)
  OR ("creationKey" IS NOT NULL AND char_length(btrim("creationKey")) BETWEEN 1 AND 128
    AND char_length("creationKey") <= 128 AND "requestFingerprint" IS NOT NULL
    AND "requestFingerprint" ~ '^[a-f0-9]{64}$' AND "sourceRfqQuoteId" IS NULL)
);
CREATE UNIQUE INDEX "PurchaseOrder_companyId_requesterId_creationKey_key"
  ON "PurchaseOrder"("companyId", "requesterId", "creationKey");
COMMIT;
