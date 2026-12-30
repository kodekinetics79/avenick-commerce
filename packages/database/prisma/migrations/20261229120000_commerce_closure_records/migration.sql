-- AlterTable
ALTER TABLE "SellerProfile" ADD COLUMN     "nameChangeRequestedAt" TIMESTAMP(3),
ADD COLUMN     "pendingBusinessNameAr" TEXT,
ADD COLUMN     "pendingBusinessNameEn" TEXT;

-- AlterTable
ALTER TABLE "SellerFinancialAdjustment" ADD COLUMN     "appliedPayoutId" TEXT;

-- AlterTable
ALTER TABLE "ProductReview" ADD COLUMN     "hiddenAt" TIMESTAMP(3),
ADD COLUMN     "hiddenById" TEXT,
ADD COLUMN     "hiddenReason" TEXT;

-- CreateTable
CREATE TABLE "CreditNote" (
    "id" TEXT NOT NULL,
    "taxInvoiceId" TEXT NOT NULL,
    "refundId" TEXT NOT NULL,
    "sellerId" TEXT,
    "creditNoteNo" TEXT NOT NULL,
    "uuid" TEXT NOT NULL,
    "netAmount" DECIMAL(12,2) NOT NULL,
    "vatAmount" DECIMAL(12,2) NOT NULL,
    "totalAmount" DECIMAL(12,2) NOT NULL,
    "currency" "Currency" NOT NULL,
    "reason" TEXT NOT NULL,
    "issuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CreditNote_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DocumentSequence" (
    "key" TEXT NOT NULL,
    "lastValue" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DocumentSequence_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "SellerInvitation" (
    "id" TEXT NOT NULL,
    "sellerId" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "title" TEXT,
    "permissions" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "acceptedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "invitedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SellerInvitation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CreditNote_uuid_key" ON "CreditNote"("uuid");

-- CreateIndex
CREATE INDEX "CreditNote_taxInvoiceId_idx" ON "CreditNote"("taxInvoiceId");

-- CreateIndex
CREATE UNIQUE INDEX "CreditNote_refundId_taxInvoiceId_key" ON "CreditNote"("refundId", "taxInvoiceId");

-- CreateIndex
CREATE UNIQUE INDEX "CreditNote_sellerId_creditNoteNo_key" ON "CreditNote"("sellerId", "creditNoteNo");

-- CreateIndex
CREATE UNIQUE INDEX "SellerInvitation_tokenHash_key" ON "SellerInvitation"("tokenHash");

-- CreateIndex
CREATE INDEX "SellerInvitation_sellerId_idx" ON "SellerInvitation"("sellerId");

-- CreateIndex
CREATE INDEX "SellerInvitation_email_idx" ON "SellerInvitation"("email");

-- CreateIndex
CREATE INDEX "SellerFinancialAdjustment_appliedPayoutId_idx" ON "SellerFinancialAdjustment"("appliedPayoutId");

-- AddForeignKey
ALTER TABLE "SellerFinancialAdjustment" ADD CONSTRAINT "SellerFinancialAdjustment_appliedPayoutId_fkey" FOREIGN KEY ("appliedPayoutId") REFERENCES "SellerPayout"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CreditNote" ADD CONSTRAINT "CreditNote_taxInvoiceId_fkey" FOREIGN KEY ("taxInvoiceId") REFERENCES "TaxInvoice"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CreditNote" ADD CONSTRAINT "CreditNote_refundId_fkey" FOREIGN KEY ("refundId") REFERENCES "Refund"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CreditNote" ADD CONSTRAINT "CreditNote_sellerId_fkey" FOREIGN KEY ("sellerId") REFERENCES "SellerProfile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SellerInvitation" ADD CONSTRAINT "SellerInvitation_sellerId_fkey" FOREIGN KEY ("sellerId") REFERENCES "SellerProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- The platform's own tax invoice (delivery fee) has no seller. NULLs are distinct
-- in a normal unique index, so "one per order" and "no repeated number" need these.
CREATE UNIQUE INDEX "TaxInvoice_platform_orderId_key" ON "TaxInvoice"("orderId") WHERE "sellerId" IS NULL;
CREATE UNIQUE INDEX "TaxInvoice_platform_invoiceNo_key" ON "TaxInvoice"("invoiceNo") WHERE "sellerId" IS NULL;
CREATE UNIQUE INDEX "CreditNote_platform_creditNoteNo_key" ON "CreditNote"("creditNoteNo") WHERE "sellerId" IS NULL;

-- Buyer replies on support tickets.
ALTER TYPE "SupportMessageRole" ADD VALUE IF NOT EXISTS 'CUSTOMER';
