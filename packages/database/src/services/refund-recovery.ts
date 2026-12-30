import { AuditAction, Prisma, type Currency } from "@prisma/client";

// Money a completed refund takes back, shared by the return path and the admin
// cancel-and-refund path. Not exported from the package barrel: every caller
// already holds the locks these writes depend on.

type Tx = Prisma.TransactionClient;

const round2 = (value: number) => Number(value.toFixed(2));

/**
 * What the buyer actually paid on an order. A PAID order with no payment rows at
 * all (imported or seeded data) is taken at its total; anything else is the sum
 * of the captured attempts.
 */
export function capturedAmount(order: {
  paymentStatus: string;
  total: Prisma.Decimal;
  payments: Array<{ status: string; amount: Prisma.Decimal }>;
}): Prisma.Decimal {
  if (order.payments.length === 0 && order.paymentStatus === "PAID") return order.total;
  return order.payments
    .filter((payment) => payment.status === "PAID" || payment.status === "PARTIALLY_PAID")
    .reduce((sum, payment) => sum.add(payment.amount), new Prisma.Decimal(0));
}

/**
 * A payout that carries deducted receivables cannot lose more than it still
 * pays. Reopen deductions until the reduction fits; they come off a later payout.
 */
async function reopenDeductions(tx: Tx, payoutId: string, needed: number, actorId: string, sellerId: string) {
  const payout = await tx.sellerPayout.findUniqueOrThrow({
    where: { id: payoutId },
    select: { amount: true, status: true, appliedAdjustments: { orderBy: { createdAt: "desc" } } },
  });
  let headroom = payout.amount;
  const reopened: string[] = [];
  for (const adjustment of payout.appliedAdjustments) {
    if (headroom.gte(needed)) break;
    await tx.sellerFinancialAdjustment.update({
      where: { id: adjustment.id },
      data: { status: "OPEN", appliedAt: null, appliedPayoutId: null },
    });
    headroom = headroom.add(adjustment.amount.abs());
    reopened.push(adjustment.id);
  }
  if (reopened.length === 0) return;
  await tx.sellerPayout.update({ where: { id: payoutId }, data: { amount: headroom } });
  await tx.auditLog.create({ data: {
    actorId,
    sellerId,
    entityType: "SellerPayout",
    entityId: payoutId,
    action: AuditAction.UPDATE,
    before: { amount: payout.amount.toFixed(2) },
    after: { amount: headroom.toFixed(2), reopenedAdjustmentIds: reopened },
  } });
}

/**
 * Recover one seller's share of a completed refund: net it out of payouts that
 * have not been paid, and book whatever has already left as an OPEN receivable.
 * The caller holds `seller-finance:<sellerId>` and has already written the
 * commission reversal row.
 */
export async function recoverSellerRefund(tx: Tx, input: {
  sellerId: string;
  orderId: string;
  refundId: string;
  /** The seller's merchandise value being refunded. */
  refundGross: number;
  commissionReversal: number;
  currency: Currency;
  refundReference: string;
  actorId: string;
  completedAt: Date;
}): Promise<void> {
  // FAILED is unpaid too: setPayoutStatus retries it, so money left on it
  // would still be transferred.
  const payoutItems = await tx.sellerPayoutItem.findMany({
    where: {
      orderId: input.orderId,
      payout: { sellerId: input.sellerId, status: { in: ["PENDING", "PROCESSING", "FAILED"] } },
    },
    include: { payout: { select: { id: true } } },
    orderBy: { id: "asc" },
  });
  let remainingGross = input.refundGross;
  let remainingCommission = input.commissionReversal;
  let nettedFromUnpaidPayouts = 0;
  for (const item of payoutItems) {
    if (remainingGross <= 0) break;
    const grossReduction = Math.min(remainingGross, Number(item.amount));
    const commissionReduction = Math.min(remainingCommission, Number(item.commission));
    const payoutReduction = round2(Math.max(0, grossReduction - commissionReduction));
    await reopenDeductions(tx, item.payout.id, payoutReduction, input.actorId, input.sellerId);
    await tx.sellerPayoutItem.update({ where: { id: item.id }, data: {
      amount: round2(Number(item.amount) - grossReduction),
      commission: round2(Number(item.commission) - commissionReduction),
      net: round2(Math.max(0, Number(item.net) - payoutReduction)),
    } });
    await tx.sellerPayout.update({ where: { id: item.payout.id }, data: {
      amount: { decrement: payoutReduction },
    } });
    remainingGross = round2(remainingGross - grossReduction);
    remainingCommission = round2(remainingCommission - commissionReduction);
    nettedFromUnpaidPayouts = round2(nettedFromUnpaidPayouts + payoutReduction);
  }
  // A payout netted to zero has nothing to transfer, and PAID otherwise
  // demands a bank reference that cannot exist. Close it here, without one.
  // PROCESSING is left alone: that transfer is already in the admin's hands.
  const emptied = await tx.sellerPayout.findMany({
    where: {
      id: { in: payoutItems.map((item) => item.payout.id) },
      status: { in: ["PENDING", "FAILED"] },
      amount: { lte: 0 },
    },
    select: { id: true, status: true, notes: true },
  });
  for (const payout of emptied) {
    const note = `Netted to zero by refund ${input.refundReference}; nothing was transferred`;
    await tx.sellerPayout.update({ where: { id: payout.id }, data: {
      status: "PAID",
      processedAt: input.completedAt,
      notes: payout.notes ? `${payout.notes}\n${note}` : note,
    } });
    await tx.commission.updateMany({
      where: {
        sellerId: input.sellerId,
        settledAt: null,
        order: { payoutItems: { some: { payoutId: payout.id } } },
      },
      data: { settledAt: input.completedAt },
    });
    await tx.auditLog.create({ data: {
      actorId: input.actorId,
      sellerId: input.sellerId,
      entityType: "SellerPayout",
      entityId: payout.id,
      action: AuditAction.STATUS_CHANGE,
      before: { status: payout.status },
      after: { status: "PAID", amount: "0.00", reason: note },
    } });
  }
  const sellerClawback = round2(Math.max(0, input.refundGross - input.commissionReversal - nettedFromUnpaidPayouts));
  if (sellerClawback > 0) {
    await tx.sellerFinancialAdjustment.create({ data: {
      sellerId: input.sellerId,
      orderId: input.orderId,
      refundId: input.refundId,
      amount: -sellerClawback,
      currency: input.currency,
      status: "OPEN",
      reason: `Completed refund ${input.refundReference} was not recoverable from an unpaid payout`,
    } });
  }
}
