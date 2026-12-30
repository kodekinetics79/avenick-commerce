-- ZATCA Phase 2 self-onboarding: supplier tax profiles, signing units and the
-- append-only chain of signed documents.
--
-- Additive only. SellerZatcaConfiguration and TaxInvoice's existing keys stay,
-- so the previous release keeps running while this one deploys. The new
-- TaxInvoice columns are nullable and not backfilled: NULLs never collide in
-- the (orderId, supplierKey) unique index.
--
-- 'SIMULATION' is added to an existing enum. PostgreSQL does not allow a new
-- enum value to be used in the transaction that adds it, so nothing in this
-- file may refer to it.

-- CreateEnum
CREATE TYPE "ZatcaVatStatus" AS ENUM ('UNKNOWN', 'REGISTERED', 'NOT_REGISTERED');

-- CreateEnum
CREATE TYPE "ZatcaResidency" AS ENUM ('UNKNOWN', 'KSA', 'NON_RESIDENT');

-- CreateEnum
CREATE TYPE "ZatcaUnitStatus" AS ENUM ('KEY_CREATED', 'COMPLIANCE_ISSUED', 'COMPLIANCE_PASSED', 'ACTIVE', 'SUSPENDED', 'REVOKED');

-- CreateEnum
CREATE TYPE "ZatcaDocumentStatus" AS ENUM ('PENDING', 'SUBMITTING', 'REPORTED', 'CLEARED', 'REJECTED');

-- AlterEnum
ALTER TYPE "ZatcaEnvironment" ADD VALUE IF NOT EXISTS 'SIMULATION';

-- AlterTable
ALTER TABLE "TaxInvoice" ADD COLUMN     "buyerDetails" JSONB,
ADD COLUMN     "holdReason" TEXT,
ADD COLUMN     "notes" TEXT,
ADD COLUMN     "paymentTerms" TEXT,
ADD COLUMN     "purchaseOrderRef" TEXT,
ADD COLUMN     "supplierKey" TEXT,
ADD COLUMN     "supplyDate" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "ZatcaOwedDraft" (
    "orderId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastTriedAt" TIMESTAMP(3),

    CONSTRAINT "ZatcaOwedDraft_pkey" PRIMARY KEY ("orderId")
);

-- CreateIndex
CREATE INDEX "ZatcaOwedDraft_lastTriedAt_createdAt_idx" ON "ZatcaOwedDraft"("lastTriedAt", "createdAt");

-- AddForeignKey
ALTER TABLE "ZatcaOwedDraft" ADD CONSTRAINT "ZatcaOwedDraft_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- CreateTable
CREATE TABLE "ZatcaTaxProfile" (
    "id" TEXT NOT NULL,
    "supplierKey" TEXT NOT NULL,
    "sellerId" TEXT,
    "vatStatus" "ZatcaVatStatus" NOT NULL DEFAULT 'UNKNOWN',
    "residency" "ZatcaResidency" NOT NULL DEFAULT 'UNKNOWN',
    "vatNumber" TEXT,
    "idScheme" TEXT,
    "idNumber" TEXT,
    "legalNameEn" TEXT NOT NULL,
    "legalNameAr" TEXT NOT NULL,
    "streetEn" TEXT NOT NULL,
    "streetAr" TEXT,
    "additionalStreet" TEXT,
    "buildingNumber" TEXT NOT NULL,
    "plotIdentification" TEXT,
    "districtEn" TEXT NOT NULL,
    "districtAr" TEXT,
    "cityEn" TEXT NOT NULL,
    "cityAr" TEXT,
    "postalZone" TEXT NOT NULL,
    "region" TEXT,
    "countryCode" TEXT NOT NULL DEFAULT 'SA',
    "businessCategory" TEXT NOT NULL,
    "branchName" TEXT NOT NULL,
    "autoIssueSimplified" BOOLEAN NOT NULL DEFAULT true,
    "thirdPartyAcceptedAt" TIMESTAMP(3),
    "thirdPartyAcceptedById" TEXT,
    "verifiedAt" TIMESTAMP(3),
    "verifiedById" TEXT,
    "paymentTerms" TEXT,
    "bankDetails" TEXT,
    "footerNote" TEXT,
    "logoUrl" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ZatcaTaxProfile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ZatcaUnit" (
    "id" TEXT NOT NULL,
    "supplierKey" TEXT NOT NULL,
    "sellerId" TEXT,
    "environment" "ZatcaEnvironment" NOT NULL,
    "status" "ZatcaUnitStatus" NOT NULL DEFAULT 'KEY_CREATED',
    "serial" TEXT NOT NULL,
    "commonName" TEXT NOT NULL,
    "vatNumber" TEXT NOT NULL,
    "sealedKey" TEXT NOT NULL,
    "csr" TEXT NOT NULL,
    "complianceToken" TEXT,
    "complianceSecret" TEXT,
    "complianceRequestId" TEXT,
    "certificate" TEXT,
    "token" TEXT,
    "secret" TEXT,
    "certificateExpiresAt" TIMESTAMP(3),
    "lastIcv" INTEGER NOT NULL DEFAULT 0,
    "lastHash" TEXT,
    "lastError" TEXT,
    "activatedAt" TIMESTAMP(3),
    "pendingStatus" "ZatcaUnitStatus",
    "pendingSealedKey" TEXT,
    "pendingCsr" TEXT,
    "pendingSerial" TEXT,
    "pendingCommonName" TEXT,
    "pendingComplianceToken" TEXT,
    "pendingComplianceSecret" TEXT,
    "pendingComplianceRequestId" TEXT,
    "pendingCertificate" TEXT,
    "pendingToken" TEXT,
    "pendingSecret" TEXT,
    "pendingCertificateExpiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ZatcaUnit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ZatcaDocument" (
    "id" TEXT NOT NULL,
    "unitId" TEXT NOT NULL,
    "taxInvoiceId" TEXT NOT NULL,
    "supplierKey" TEXT NOT NULL,
    "documentKey" TEXT NOT NULL,
    "typeCode" TEXT NOT NULL,
    "profile" "ZatcaInvoiceType" NOT NULL,
    "number" TEXT NOT NULL,
    "uuid" TEXT NOT NULL,
    "icv" INTEGER NOT NULL,
    "previousHash" TEXT NOT NULL,
    "hash" TEXT NOT NULL,
    "signedXml" TEXT NOT NULL,
    "qrCode" TEXT NOT NULL,
    "model" JSONB NOT NULL,
    "netAmount" DECIMAL(12,2) NOT NULL,
    "vatAmount" DECIMAL(12,2) NOT NULL,
    "totalAmount" DECIMAL(12,2) NOT NULL,
    "originalDocumentId" TEXT,
    "reason" TEXT,
    "status" "ZatcaDocumentStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3),
    "leaseUntil" TIMESTAMP(3),
    "httpStatus" INTEGER,
    "response" JSONB,
    "clearedXml" TEXT,
    "isTest" BOOLEAN NOT NULL DEFAULT false,
    "issuedById" TEXT,
    "issuedAt" TIMESTAMP(3) NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ZatcaDocument_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ZatcaTaxProfile_supplierKey_key" ON "ZatcaTaxProfile"("supplierKey");

-- CreateIndex
CREATE INDEX "ZatcaTaxProfile_sellerId_idx" ON "ZatcaTaxProfile"("sellerId");

-- CreateIndex
CREATE INDEX "ZatcaUnit_sellerId_idx" ON "ZatcaUnit"("sellerId");

-- CreateIndex
CREATE UNIQUE INDEX "ZatcaUnit_supplierKey_environment_key" ON "ZatcaUnit"("supplierKey", "environment");

-- CreateIndex
CREATE UNIQUE INDEX "ZatcaDocument_uuid_key" ON "ZatcaDocument"("uuid");

-- CreateIndex
CREATE INDEX "ZatcaDocument_originalDocumentId_idx" ON "ZatcaDocument"("originalDocumentId");

-- CreateIndex
CREATE INDEX "ZatcaDocument_status_nextAttemptAt_idx" ON "ZatcaDocument"("status", "nextAttemptAt");

-- CreateIndex
CREATE UNIQUE INDEX "ZatcaDocument_unitId_icv_key" ON "ZatcaDocument"("unitId", "icv");

-- CreateIndex
CREATE UNIQUE INDEX "ZatcaDocument_supplierKey_number_key" ON "ZatcaDocument"("supplierKey", "number");

-- CreateIndex
CREATE UNIQUE INDEX "ZatcaDocument_taxInvoiceId_documentKey_key" ON "ZatcaDocument"("taxInvoiceId", "documentKey");

-- CreateIndex
CREATE UNIQUE INDEX "TaxInvoice_orderId_supplierKey_key" ON "TaxInvoice"("orderId", "supplierKey");

-- AddForeignKey
ALTER TABLE "ZatcaTaxProfile" ADD CONSTRAINT "ZatcaTaxProfile_sellerId_fkey" FOREIGN KEY ("sellerId") REFERENCES "SellerProfile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ZatcaUnit" ADD CONSTRAINT "ZatcaUnit_sellerId_fkey" FOREIGN KEY ("sellerId") REFERENCES "SellerProfile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ZatcaDocument" ADD CONSTRAINT "ZatcaDocument_unitId_fkey" FOREIGN KEY ("unitId") REFERENCES "ZatcaUnit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ZatcaDocument" ADD CONSTRAINT "ZatcaDocument_taxInvoiceId_fkey" FOREIGN KEY ("taxInvoiceId") REFERENCES "TaxInvoice"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ZatcaDocument" ADD CONSTRAINT "ZatcaDocument_originalDocumentId_fkey" FOREIGN KEY ("originalDocumentId") REFERENCES "ZatcaDocument"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- A signed document is a legal record: it is never deleted, and only what
-- records its submission may move. Comparing the whole row minus those columns
-- means a column added later is protected without editing this function.
-- A reported, cleared or rejected document has its answer, so its status stays.
CREATE OR REPLACE FUNCTION "zatca_document_immutable"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  submission_columns CONSTANT text[] := ARRAY[
    'status', 'attempts', 'nextAttemptAt', 'leaseUntil', 'httpStatus', 'response', 'clearedXml', 'updatedAt'
  ];
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'zatca_document_immutable: document % cannot be deleted', OLD."id";
  END IF;
  IF (to_jsonb(NEW) - submission_columns) IS DISTINCT FROM (to_jsonb(OLD) - submission_columns) THEN
    RAISE EXCEPTION 'zatca_document_immutable: the signed content of document % cannot change', OLD."id";
  END IF;
  IF OLD."status" IN ('REPORTED', 'CLEARED', 'REJECTED') AND NEW."status" IS DISTINCT FROM OLD."status" THEN
    RAISE EXCEPTION 'zatca_document_immutable: the status of document % is already %', OLD."id", OLD."status";
  END IF;
  IF OLD."clearedXml" IS NOT NULL AND NEW."clearedXml" IS DISTINCT FROM OLD."clearedXml" THEN
    RAISE EXCEPTION 'zatca_document_immutable: the cleared XML of document % is already stored', OLD."id";
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "zatca_document_immutable"
  BEFORE UPDATE OR DELETE ON "ZatcaDocument"
  FOR EACH ROW EXECUTE FUNCTION "zatca_document_immutable"();

-- TRUNCATE skips row triggers, so the table needs its own statement-level guard.
CREATE OR REPLACE FUNCTION "zatca_document_no_truncate"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'zatca_document_immutable: the signed documents cannot be truncated';
END;
$$;

CREATE TRIGGER "zatca_document_no_truncate"
  BEFORE TRUNCATE ON "ZatcaDocument"
  FOR EACH STATEMENT EXECUTE FUNCTION "zatca_document_no_truncate"();

-- A unit's counter only moves forward: a reset would reissue counter values and
-- fork the hash chain. The last hash belongs to the counter, so it moves only
-- with it.
CREATE OR REPLACE FUNCTION "zatca_unit_counter"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW."lastIcv" < OLD."lastIcv" THEN
    RAISE EXCEPTION 'zatca_unit_counter: the counter of unit % cannot go back from % to %',
      OLD."id", OLD."lastIcv", NEW."lastIcv";
  END IF;
  IF NEW."lastIcv" = OLD."lastIcv" AND NEW."lastHash" IS DISTINCT FROM OLD."lastHash" THEN
    RAISE EXCEPTION 'zatca_unit_counter: the last hash of unit % changes only with its counter', OLD."id";
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "zatca_unit_counter"
  BEFORE UPDATE ON "ZatcaUnit"
  FOR EACH ROW EXECUTE FUNCTION "zatca_unit_counter"();
