/**
 * What a seller is shown about platform discounts and the orders behind a
 * payout. Reads only: no money figure is written or recalculated here.
 */
import { Prisma } from "@prisma/client";
import { db } from "../client";

const ZERO = new Prisma.Decimal(0);

export const SELLER_PAYOUTS_PER_PAGE = 12;
export const SELLER_PAYOUT_LINES_PER_PAGE = 100;

/**
 * What promotions and coupons took off each of this seller's lines, before VAT.
 * A line with no price trace (older or quote-backed) or no discount is absent.
 */
export async function getSellerLineDiscounts(sellerId: string, orderIds: string[]) {
  const byLine = new Map<string, Prisma.Decimal>();
  const byOrder = new Map<string, Prisma.Decimal>();
  const items = await db.orderItem.findMany({
    where: { sellerId, orderId: { in: orderIds } },
    select: { id: true, orderId: true },
  });
  const orderOf = new Map(items.map((item) => [item.id, item.orderId]));
  const traces = await db.orderLinePriceTrace.findMany({
    where: { orderItemId: { in: [...orderOf.keys()] } },
    select: { orderItemId: true, promotionDiscount: true, couponDiscount: true },
  });
  for (const trace of traces) {
    const discount = trace.promotionDiscount.add(trace.couponDiscount);
    if (discount.lte(0)) continue;
    const orderId = orderOf.get(trace.orderItemId)!;
    byLine.set(trace.orderItemId, discount);
    byOrder.set(orderId, (byOrder.get(orderId) ?? ZERO).add(discount));
  }
  return { byLine, byOrder };
}

/**
 * One page of this seller's payouts, newest first. Each carries the sums over
 * all the orders it covers, taken in the database; the orders themselves are
 * read a page at a time by getSellerPayoutLines. Figures for the whole history
 * are not to be summed from a page.
 *
 * A payout pays `linesNet - receivableDeducted + difference`. The difference is
 * zero unless a refund was larger than what was left on the payout: the lines
 * give up the whole refund, the payout only what it holds, and the rest is
 * booked as a debt (workflow.setReturnStatus).
 */
export async function getSellerPayoutStatements(sellerId: string, page = 1) {
  const payouts = await db.sellerPayout.findMany({
    where: { sellerId },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    skip: (page - 1) * SELLER_PAYOUTS_PER_PAGE,
    take: SELLER_PAYOUTS_PER_PAGE,
    select: {
      id: true,
      amount: true,
      receivableDeducted: true,
      currency: true,
      status: true,
      reference: true,
      periodFrom: true,
      periodTo: true,
      processedAt: true,
    },
  });
  const sums = await db.sellerPayoutItem.groupBy({
    by: ["payoutId"],
    where: { payoutId: { in: payouts.map((payout) => payout.id) } },
    _sum: { amount: true, commission: true, net: true },
    _count: { _all: true },
  });
  const sumsOf = new Map(sums.map((row) => [row.payoutId, row]));
  return payouts.map((payout) => {
    const row = sumsOf.get(payout.id);
    const lineCount = row?._count._all ?? 0;
    const linesNet = row?._sum.net ?? ZERO;
    return {
      ...payout,
      lineCount,
      gross: row?._sum.amount ?? ZERO,
      commission: row?._sum.commission ?? ZERO,
      linesNet,
      difference: lineCount ? payout.amount.sub(linesNet.sub(payout.receivableDeducted)) : ZERO,
    };
  });
}

/**
 * One page of the orders a payout covers, oldest order first. The payout id
 * comes from a URL, so the read is scoped to the seller: another seller's
 * payout has no lines.
 */
export async function getSellerPayoutLines(sellerId: string, payoutId: string, page = 1) {
  const items = await db.sellerPayoutItem.findMany({
    where: { payoutId, payout: { sellerId } },
    orderBy: [{ order: { createdAt: "asc" } }, { id: "asc" }],
    skip: (page - 1) * SELLER_PAYOUT_LINES_PER_PAGE,
    take: SELLER_PAYOUT_LINES_PER_PAGE,
    select: {
      orderId: true,
      amount: true,
      commission: true,
      net: true,
      order: { select: { orderNumber: true } },
    },
  });
  const discounts = await getSellerLineDiscounts(sellerId, items.map((item) => item.orderId));
  return items.map((item) => ({
    orderId: item.orderId,
    orderNumber: item.order.orderNumber,
    gross: item.amount,
    discount: discounts.byOrder.get(item.orderId) ?? null,
    commission: item.commission,
    net: item.net,
  }));
}
