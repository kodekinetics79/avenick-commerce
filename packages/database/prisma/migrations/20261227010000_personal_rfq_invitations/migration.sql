-- Additive, false for existing invitations. No existing row gains personal access.
-- PostgreSQL uses a constant default without rewriting the table; lock wait is bounded.
-- Roll back application code first; retain this column/evidence. Removing it requires
-- a separate forward migration after personal invitation writers/readers are retired.
BEGIN;
SET LOCAL lock_timeout = '5s';
ALTER TABLE "RFQSupplierInvitation" ADD COLUMN "isBuyerInitiated" BOOLEAN NOT NULL DEFAULT false;

CREATE FUNCTION "guard_personal_rfq_invitation"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND (
    NEW."isBuyerInitiated" IS DISTINCT FROM OLD."isBuyerInitiated"
    OR NEW."invitedById" IS DISTINCT FROM OLD."invitedById"
    OR NEW."rfqId" IS DISTINCT FROM OLD."rfqId"
    OR NEW."sellerId" IS DISTINCT FROM OLD."sellerId"
  ) THEN
    RAISE EXCEPTION 'RFQ invitation provenance is immutable';
  END IF;
  IF NEW."isBuyerInitiated" AND NOT EXISTS (
    SELECT 1 FROM "RFQRequest" r
    WHERE r.id = NEW."rfqId" AND r."companyId" IS NULL
      AND r."buyerId" = NEW."invitedById" AND r."creationKey" IS NULL
  ) THEN
    RAISE EXCEPTION 'Personal invitation requires its personal RFQ buyer';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "RFQSupplierInvitation_personal_provenance_guard"
  BEFORE INSERT OR UPDATE ON "RFQSupplierInvitation"
  FOR EACH ROW EXECUTE FUNCTION "guard_personal_rfq_invitation"();
COMMIT;
