import type { Prisma } from "@prisma/client";

/**
 * An order whose money is already committed to the seller: it sits on one of
 * their payouts, or its commission is settled. A refund on such an order is a
 * debt; a refund on any other order is netted in that order's own settlement line.
 */
export function sellerCommittedOrderWhere(sellerId: string): Prisma.OrderWhereInput {
  return {
    OR: [
      { payoutItems: { some: { payout: { sellerId } } } },
      { commissions: { some: { sellerId, settledAt: { not: null } } } },
    ],
  };
}

/** The open receivables the next payout must deduct. */
export function committedReceivableWhere(sellerId: string): Prisma.SellerFinancialAdjustmentWhereInput {
  return { sellerId, status: "OPEN", order: sellerCommittedOrderWhere(sellerId) };
}
