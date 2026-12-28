-- Additive provenance. Existing legacy RFQs retain their existing workflow.
-- Roll back app code before retiring this feature; preserve provenance on rollback.
-- A later forward migration may remove the column only after readers/writers retire.
BEGIN;
SET LOCAL lock_timeout = '5s';
ALTER TABLE "RFQRequest" ADD COLUMN "isPersonal" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "RFQRequest" ADD CONSTRAINT "RFQRequest_personal_scope_check"
  CHECK (NOT "isPersonal" OR ("companyId" IS NULL AND "creationKey" IS NULL AND "sellerId" IS NULL));

CREATE FUNCTION "guard_personal_rfq_scope"() RETURNS trigger AS $$
BEGIN
  IF NEW."isPersonal" IS DISTINCT FROM OLD."isPersonal"
    OR (OLD."isPersonal" AND NEW."buyerId" IS DISTINCT FROM OLD."buyerId") THEN
    RAISE EXCEPTION 'Personal RFQ provenance is immutable';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "RFQRequest_personal_scope_guard"
  BEFORE UPDATE ON "RFQRequest"
  FOR EACH ROW EXECUTE FUNCTION "guard_personal_rfq_scope"();
COMMIT;
