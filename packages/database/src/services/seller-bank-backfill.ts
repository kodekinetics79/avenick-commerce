import { Prisma } from "@prisma/client";

import {
  encryptSellerBankDetails,
  isEncryptedSellerBankDetails,
  parseSellerBankDetails,
} from "./seller-settings";

export interface SellerBankBackfillStore {
  findMany(args: {
    where: { bankDetails: { not: typeof Prisma.JsonNull } };
    select: { id: true };
  }): Promise<Array<{ id: string }>>;
  findUnique(args: {
    where: { id: string };
    select: { bankDetails: true };
  }): Promise<{ bankDetails: unknown } | null>;
  updateMany(args: {
    where: { id: string; bankDetails: { equals: Prisma.InputJsonValue } };
    data: { bankDetails: Prisma.InputJsonObject };
  }): Promise<{ count: number }>;
}

/**
 * Encrypt legacy payout details without overwriting a seller's concurrent edit.
 * Each write is compare-and-swap fenced by the exact JSON value that was read;
 * a race causes a fresh read and retries the new value instead of restoring the
 * stale deploy-time snapshot.
 */
export async function backfillLegacySellerBankDetails(
  store: SellerBankBackfillStore,
): Promise<{ migrated: number; skipped: number }> {
  const sellers = await store.findMany({
    where: { bankDetails: { not: Prisma.JsonNull } },
    select: { id: true },
  });

  let migrated = 0;
  let skipped = 0;
  for (const seller of sellers) {
    let finished = false;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const current = await store.findUnique({
        where: { id: seller.id },
        select: { bankDetails: true },
      });
      if (!current || current.bankDetails == null || current.bankDetails === Prisma.JsonNull) {
        skipped += 1;
        finished = true;
        break;
      }
      if (isEncryptedSellerBankDetails(current.bankDetails)) {
        skipped += 1;
        finished = true;
        break;
      }

      const details = parseSellerBankDetails(current.bankDetails);
      if (!details) throw new Error(`Seller ${seller.id} has banking data that cannot be safely migrated`);
      const encrypted = encryptSellerBankDetails(details, details.updatedAt || new Date().toISOString());
      const result = await store.updateMany({
        where: {
          id: seller.id,
          bankDetails: { equals: current.bankDetails as Prisma.InputJsonValue },
        },
        data: { bankDetails: encrypted as unknown as Prisma.InputJsonObject },
      });
      if (result.count === 1) {
        migrated += 1;
        finished = true;
        break;
      }
    }
    if (!finished) throw new Error(`Seller ${seller.id} banking data changed repeatedly during encryption backfill`);
  }

  return { migrated, skipped };
}
