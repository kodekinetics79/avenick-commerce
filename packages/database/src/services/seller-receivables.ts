import { Prisma, type Currency } from "@prisma/client";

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

/**
 * A failed transfer sent nothing, so what was refunded while it was with the
 * bank comes off the payout before it is retried. A debt larger than the payout
 * keeps the difference open for the next settlement.
 *
 * The caller holds the seller-finance lock. Returns the amount taken off.
 */
export async function deductReceivablesFromPayout(
  tx: Prisma.TransactionClient,
  payout: { id: string; sellerId: string; currency: Currency; amount: Prisma.Decimal },
) {
  const debts = await tx.sellerFinancialAdjustment.findMany({
    where: {
      sellerId: payout.sellerId,
      currency: payout.currency,
      status: "OPEN",
      order: { payoutItems: { some: { payoutId: payout.id } } },
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { id: true, amount: true },
  });
  let left = payout.amount;
  for (const debt of debts) {
    if (left.lte(0)) break;
    const owed = debt.amount.abs();
    const taken = Prisma.Decimal.min(left, owed);
    left = left.sub(taken);
    await tx.sellerFinancialAdjustment.update({
      where: { id: debt.id },
      // Debts are stored negative, so adding what was taken shrinks them.
      data: taken.eq(owed) ? { status: "APPLIED", appliedAt: new Date() } : { amount: { increment: taken } },
    });
  }
  const deducted = payout.amount.sub(left);
  if (deducted.gt(0)) {
    await tx.sellerPayout.update({
      where: { id: payout.id },
      data: { amount: left, receivableDeducted: { increment: deducted } },
    });
  }
  return deducted;
}
