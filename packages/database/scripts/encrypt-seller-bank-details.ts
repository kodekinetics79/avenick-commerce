import { Prisma } from "@prisma/client";
import { isEncryptionConfigured } from "@avenick/utils/crypto";
import { db } from "../src/index";
import {
  isEncryptedSellerBankDetails,
} from "../src/services/seller-settings";
import { backfillLegacySellerBankDetails } from "../src/services/seller-bank-backfill";

async function main() {
  const sellers = await db.sellerProfile.findMany({
    where: { bankDetails: { not: Prisma.JsonNull } },
    select: { id: true, bankDetails: true },
  });

  const legacy = sellers.filter((seller) => !isEncryptedSellerBankDetails(seller.bankDetails));
  const verifyOnly = process.argv.includes("--verify-only");
  if (legacy.length > 0 && verifyOnly) {
    throw new Error(`Seller banking encryption verification failed: ${legacy.length} legacy record(s) remain`);
  }
  if (legacy.length > 0 && !isEncryptionConfigured()) {
    throw new Error("PII encryption keys must be configured before banking details can be backfilled");
  }

  const { migrated, skipped } = await backfillLegacySellerBankDetails(db.sellerProfile);

  const remaining = await db.sellerProfile.findMany({
    where: { bankDetails: { not: Prisma.JsonNull } },
    select: { id: true, bankDetails: true },
  });
  const unencrypted = remaining.filter((seller) => !isEncryptedSellerBankDetails(seller.bankDetails));
  if (unencrypted.length > 0) {
    throw new Error(`Seller banking encryption verification failed: ${unencrypted.length} legacy record(s) remain`);
  }

  process.stdout.write(`Encrypted ${migrated} seller banking record(s); verified ${remaining.length}; skipped ${skipped}.\n`);
}

main()
  .catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
