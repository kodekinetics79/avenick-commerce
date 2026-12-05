-- Expand the old platform-wide invoice into a seller-scoped ZATCA ledger.
-- Legacy rows are preserved. A seller is backfilled only when the order has
-- exactly one supplier; guessing on a multi-seller order would expose the
-- wrong legal document to the wrong organization.
CREATE TYPE "ZatcaInvoiceType" AS ENUM ('STANDARD', 'SIMPLIFIED');
CREATE TYPE "ZatcaSubmissionStatus" AS ENUM ('DRAFT', 'READY', 'SUBMITTING', 'REPORTED', 'CLEARED', 'REJECTED', 'FAILED');
CREATE TYPE "ZatcaEnvironment" AS ENUM ('SANDBOX', 'PRODUCTION');

DROP INDEX "TaxInvoice_orderId_key";
DROP INDEX "TaxInvoice_invoiceNo_key";

ALTER TABLE "TaxInvoice"
  ALTER COLUMN "invoiceNo" DROP NOT NULL,
  ALTER COLUMN "issuedAt" DROP NOT NULL,
  ALTER COLUMN "issuedAt" DROP DEFAULT,
  ADD COLUMN "sellerId" TEXT,
  ADD COLUMN "invoiceUuid" TEXT,
  ADD COLUMN "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ADD COLUMN "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ADD COLUMN "netAmount" DECIMAL(12,2),
  ADD COLUMN "invoiceType" "ZatcaInvoiceType",
  ADD COLUMN "submissionStatus" "ZatcaSubmissionStatus" NOT NULL DEFAULT 'DRAFT',
  ADD COLUMN "buyerSnapshot" JSONB,
  ADD COLUMN "sellerSnapshot" JSONB,
  ADD COLUMN "unsignedXml" TEXT,
  ADD COLUMN "signedXml" TEXT,
  ADD COLUMN "invoiceHash" TEXT,
  ADD COLUMN "previousInvoiceHash" TEXT,
  ADD COLUMN "icv" INTEGER,
  ADD COLUMN "qrCode" TEXT,
  ADD COLUMN "zatcaRequestId" TEXT,
  ADD COLUMN "zatcaStatusCode" INTEGER,
  ADD COLUMN "zatcaResponse" JSONB,
  ADD COLUMN "submittedAt" TIMESTAMP(3),
  ADD COLUMN "acceptedAt" TIMESTAMP(3);

UPDATE "TaxInvoice" ti
SET "sellerId" = suppliers."sellerId"
FROM (
  SELECT "orderId", MIN("sellerId") AS "sellerId"
  FROM "OrderItem"
  GROUP BY "orderId"
  HAVING COUNT(DISTINCT "sellerId") = 1
) suppliers
WHERE suppliers."orderId" = ti."orderId";

UPDATE "TaxInvoice" ti
SET
  "invoiceUuid" = CONCAT(
    SUBSTR(MD5(ti.id), 1, 8), '-', SUBSTR(MD5(ti.id), 9, 4), '-',
    SUBSTR(MD5(ti.id), 13, 4), '-', SUBSTR(MD5(ti.id), 17, 4), '-', SUBSTR(MD5(ti.id), 21, 12)
  ),
  "netAmount" = ti."totalAmount" - ti."vatAmount",
  "invoiceType" = CASE WHEN o."companyId" IS NULL THEN 'SIMPLIFIED'::"ZatcaInvoiceType" ELSE 'STANDARD'::"ZatcaInvoiceType" END,
  "buyerSnapshot" = '{}'::jsonb,
  "sellerSnapshot" = '{}'::jsonb
FROM "Order" o
WHERE o.id = ti."orderId";

ALTER TABLE "TaxInvoice"
  ALTER COLUMN "invoiceUuid" SET NOT NULL,
  ALTER COLUMN "netAmount" SET NOT NULL,
  ALTER COLUMN "invoiceType" SET NOT NULL,
  ALTER COLUMN "buyerSnapshot" SET NOT NULL,
  ALTER COLUMN "sellerSnapshot" SET NOT NULL;

CREATE UNIQUE INDEX "TaxInvoice_invoiceUuid_key" ON "TaxInvoice"("invoiceUuid");
CREATE UNIQUE INDEX "TaxInvoice_orderId_sellerId_key" ON "TaxInvoice"("orderId", "sellerId");
CREATE UNIQUE INDEX "TaxInvoice_sellerId_invoiceNo_key" ON "TaxInvoice"("sellerId", "invoiceNo");
CREATE INDEX "TaxInvoice_sellerId_submissionStatus_createdAt_idx" ON "TaxInvoice"("sellerId", "submissionStatus", "createdAt");
CREATE INDEX "TaxInvoice_orderId_idx" ON "TaxInvoice"("orderId");

ALTER TABLE "TaxInvoice"
  ADD CONSTRAINT "TaxInvoice_sellerId_fkey" FOREIGN KEY ("sellerId") REFERENCES "SellerProfile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "SellerZatcaConfiguration" (
  "id" TEXT NOT NULL,
  "sellerId" TEXT NOT NULL,
  "environment" "ZatcaEnvironment" NOT NULL DEFAULT 'SANDBOX',
  "enabled" BOOLEAN NOT NULL DEFAULT false,
  "deviceSerial" TEXT NOT NULL,
  "credentialReference" TEXT NOT NULL,
  "lastIcv" INTEGER NOT NULL DEFAULT 0,
  "previousInvoiceHash" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SellerZatcaConfiguration_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SellerZatcaConfiguration_sellerId_key" ON "SellerZatcaConfiguration"("sellerId");
ALTER TABLE "SellerZatcaConfiguration"
  ADD CONSTRAINT "SellerZatcaConfiguration_sellerId_fkey" FOREIGN KEY ("sellerId") REFERENCES "SellerProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
