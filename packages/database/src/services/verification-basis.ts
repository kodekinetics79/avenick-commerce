import type { DocumentType, Prisma } from "@prisma/client";

// What an approved seller document may still be cited for. Kept free of the
// database client so app code (and its mocked tests) can import it on its own.

/**
 * Types that are no evidence at all without an expiry date: an undated licence
 * would count as current for ever. Other expiring types may be filed undated.
 */
export const EXPIRY_REQUIRED_DOCUMENT_TYPES: readonly DocumentType[] = ["TRADE_LICENSE"];

/**
 * The seller documents a buyer's "Verified" mark may cite: approved, reviewed
 * and still in date. A licence approved before an expiry was required stays on
 * file and the seller stays listed; it just cannot back the mark.
 */
export function verificationBasisWhere(now = new Date()) {
  return {
    status: "APPROVED",
    reviewedAt: { not: null },
    OR: [
      { expiryDate: { gt: now } },
      { expiryDate: null, type: { notIn: [...EXPIRY_REQUIRED_DOCUMENT_TYPES] } },
    ],
  } satisfies Prisma.SellerDocumentWhereInput;
}
