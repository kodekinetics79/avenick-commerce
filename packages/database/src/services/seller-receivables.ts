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
 * Take open refund debts off a payout that has not been sent: every committed
 * debt of the seller in its currency, so no transfer includes refunded money.
 * `ownOrdersOnly` limits it to debts on the payout's own orders. A debt larger
 * than the payout keeps the difference open for the next settlement.
 *
 * The caller holds the seller-finance lock. Returns the amount taken off.
 */
export async function deductReceivablesFromPayout(
  tx: Prisma.TransactionClient,
  payout: { id: string; sellerId: string; currency: Currency; amount: Prisma.Decimal },
  { ownOrdersOnly = false } = {},
) {
  const debts = await tx.sellerFinancialAdjustment.findMany({
    where: {
      AND: [
        committedReceivableWhere(payout.sellerId),
        { currency: payout.currency },
        ownOrdersOnly ? { order: { payoutItems: { some: { payoutId: payout.id } } } } : {},
      ],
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
