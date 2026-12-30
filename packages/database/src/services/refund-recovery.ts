import { Prisma, type Currency } from "@prisma/client";
import { sellerCommittedOrderWhere } from "./seller-receivables";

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
 * Recover one seller's share of a completed refund: net it out of payouts that
 * have not been sent, and book what has already left as an OPEN receivable.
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
}): Promise<void> {
  const payoutItems = await tx.sellerPayoutItem.findMany({
    where: {
      orderId: input.orderId,
      // FAILED payouts are retried for their stored amount, so they give back too.
      // A PROCESSING amount is already with the bank: its share becomes a debt.
      payout: { sellerId: input.sellerId, status: { in: ["PENDING", "FAILED"] } },
    },
    include: { payout: { select: { id: true, amount: true } } },
    orderBy: { id: "asc" },
  });
  // A payout can be smaller than its lines (receivables netted out of it),
  // so what it can still give back is its own amount, not the line's.
  const payoutLeft = new Map(payoutItems.map((item) => [item.payout.id, Number(item.payout.amount)]));
  let remainingGross = input.refundGross;
  let remainingCommission = input.commissionReversal;
  let nettedFromUnpaidPayouts = 0;
  for (const item of payoutItems) {
    if (remainingGross <= 0) break;
    const grossReduction = Math.min(remainingGross, Number(item.amount));
    const commissionReduction = Math.min(remainingCommission, Number(item.commission));
    const payoutReduction = round2(Math.max(0, grossReduction - commissionReduction));
    await tx.sellerPayoutItem.update({ where: { id: item.id }, data: {
      amount: round2(Number(item.amount) - grossReduction),
      commission: round2(Number(item.commission) - commissionReduction),
      net: round2(Math.max(0, Number(item.net) - payoutReduction)),
    } });
    const left = payoutLeft.get(item.payout.id)!;
    const recovered = Math.min(left, payoutReduction);
    payoutLeft.set(item.payout.id, round2(left - recovered));
    await tx.sellerPayout.update({ where: { id: item.payout.id }, data: {
      amount: { decrement: recovered },
    } });
    remainingGross = round2(remainingGross - grossReduction);
    remainingCommission = round2(remainingCommission - commissionReduction);
    nettedFromUnpaidPayouts = round2(nettedFromUnpaidPayouts + recovered);
  }
  const sellerClawback = round2(Math.max(0, input.refundGross - input.commissionReversal - nettedFromUnpaidPayouts));
  // An order whose money was never committed owes nothing back: settlement
  // nets this refund in the order's own line.
  const committed = sellerClawback > 0 && await tx.order.count({
    where: { id: input.orderId, ...sellerCommittedOrderWhere(input.sellerId) },
  }) > 0;
  if (committed) {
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
