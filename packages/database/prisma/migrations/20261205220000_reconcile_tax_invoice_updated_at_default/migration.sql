-- Keep the database default aligned with Prisma's `@updatedAt` semantics.
--
-- The seller-scoped ZATCA migration added this column with a temporary
-- CURRENT_TIMESTAMP default so existing invoice rows could be expanded
-- safely. New writes are now owned by Prisma, which supplies `updatedAt` on
-- every create/update. Leaving the database default in place creates schema
-- drift and can conceal writers that bypass the application contract.
ALTER TABLE "TaxInvoice"
  ALTER COLUMN "updatedAt" DROP DEFAULT;
