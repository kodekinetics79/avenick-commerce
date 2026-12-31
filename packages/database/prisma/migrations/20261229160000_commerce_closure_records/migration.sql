-- AlterTable
ALTER TABLE "SellerProfile" ADD COLUMN     "nameChangeRequestedAt" TIMESTAMP(3),
ADD COLUMN     "pendingBusinessNameAr" TEXT,
ADD COLUMN     "pendingBusinessNameEn" TEXT;

-- AlterTable
ALTER TABLE "ProductReview" ADD COLUMN     "hiddenAt" TIMESTAMP(3),
ADD COLUMN     "hiddenById" TEXT,
ADD COLUMN     "hiddenReason" TEXT;

-- Buyer replies on support tickets.
ALTER TYPE "SupportMessageRole" ADD VALUE IF NOT EXISTS 'CUSTOMER';
