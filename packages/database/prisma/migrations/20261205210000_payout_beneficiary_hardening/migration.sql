-- A payout may be marked paid only against one globally unique, canonical
-- transfer reference and a non-secret snapshot of the selected beneficiary.
ALTER TABLE "SellerPayout"
  ADD COLUMN "referenceKey" TEXT,
  ADD COLUMN "beneficiarySnapshot" JSONB;

-- Preserve existing references while canonicalising their collision identity.
-- The explicit check gives deployment a useful refusal instead of allowing two
-- historical rows to acquire the same unique key nondeterministically.
UPDATE "SellerPayout"
SET "referenceKey" = NULLIF(
  UPPER(REGEXP_REPLACE(BTRIM("reference"), '\s+', ' ', 'g')),
  ''
)
WHERE "reference" IS NOT NULL;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM "SellerPayout"
    WHERE "referenceKey" IS NOT NULL
    GROUP BY "referenceKey"
    HAVING COUNT(*) > 1
  ) THEN
    RAISE EXCEPTION 'SellerPayout contains duplicate canonical transfer references; reconcile them before applying payout beneficiary hardening';
  END IF;
END $$;

CREATE UNIQUE INDEX "SellerPayout_referenceKey_key"
  ON "SellerPayout"("referenceKey");
