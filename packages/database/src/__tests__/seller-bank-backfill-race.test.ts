import { beforeAll, describe, expect, it } from "vitest";

import { backfillLegacySellerBankDetails } from "../services/seller-bank-backfill";
import { parseSellerBankDetails } from "../services/seller-settings";

beforeAll(() => {
  process.env.PII_ENCRYPTION_KEYS = JSON.stringify({ test: Buffer.alloc(32, 9).toString("base64") });
  process.env.PII_ENCRYPTION_ACTIVE_KEY_ID = "test";
});

describe("legacy seller bank backfill", () => {
  it("never overwrites a concurrent seller bank-account change with its stale snapshot", async () => {
    const oldDetails = {
      iban: "SA0380000000608010167519",
      bankName: "Old Bank",
      accountName: "Old Account",
      updatedAt: "2026-01-01T00:00:00.000Z",
    };
    const concurrentDetails = {
      iban: "AE070331234567890123456",
      bankName: "Current Bank",
      accountName: "Current Account",
      updatedAt: "2026-12-05T12:00:00.000Z",
    };
    let stored: unknown = oldDetails;
    let firstWrite = true;

    const result = await backfillLegacySellerBankDetails({
      findMany: async () => [{ id: "seller-1" }],
      findUnique: async () => ({ bankDetails: stored }),
      updateMany: async (args) => {
        if (firstWrite) {
          firstWrite = false;
          stored = concurrentDetails;
        }
        if (JSON.stringify(args.where.bankDetails.equals) !== JSON.stringify(stored)) return { count: 0 };
        stored = args.data.bankDetails;
        return { count: 1 };
      },
    });

    expect(result).toEqual({ migrated: 1, skipped: 0 });
    expect(parseSellerBankDetails(stored)).toEqual({
      ...concurrentDetails,
      iban: "AE070331234567890123456",
    });
  });
});
