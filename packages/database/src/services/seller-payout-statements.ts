/**
 * What a seller is shown about platform discounts and the orders behind a
 * payout. Reads only: no money figure is written or recalculated here.
 */
import { Prisma } from "@prisma/client";
import { db } from "../client";

const ZERO = new Prisma.Decimal(0);

export const SELLER_PAYOUTS_PER_PAGE = 12;

/** One query takes at most 32,767 bind parameters, so long id lists are read in parts. */
const IDS_PER_QUERY = 10_000;

async function readInChunks<T>(ids: string[], read: (chunk: string[]) => Promise<T[]>): Promise<T[]> {
  const rows: T[] = [];
  for (let start = 0; start < ids.length; start += IDS_PER_QUERY) {
    for (const row of await read(ids.slice(start, start + IDS_PER_QUERY))) rows.push(row);
  }
  return rows;
}

/**
 * What promotions and coupons took off each of this seller's lines, before VAT.
 * A line with no price trace (older or quote-backed) or no discount is absent.
 */
export async function getSellerLineDiscounts(sellerId: string, orderIds: string[]) {
  const byLine = new Map<string, Prisma.Decimal>();
  const byOrder = new Map<string, Prisma.Decimal>();
  const items = await readInChunks(orderIds, (chunk) => db.orderItem.findMany({
    where: { sellerId, orderId: { in: chunk } },
    select: { id: true, orderId: true },
  }));
  const orderOf = new Map(items.map((item) => [item.id, item.orderId]));
  const traces = await readInChunks([...orderOf.keys()], (chunk) => db.orderLinePriceTrace.findMany({
    where: { orderItemId: { in: chunk } },
    select: { orderItemId: true, promotionDiscount: true, couponDiscount: true },
  }));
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
 * One page of this seller's payouts, newest first, each with the orders it
 * covers. Figures for the whole history are not to be summed from a page.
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
      items: {
        orderBy: [{ order: { createdAt: "asc" } }, { id: "asc" }],
        select: {
          orderId: true,
          amount: true,
          commission: true,
          net: true,
          order: { select: { orderNumber: true } },
        },
      },
    },
  });
  const discounts = await getSellerLineDiscounts(
    sellerId,
    payouts.flatMap((payout) => payout.items.map((item) => item.orderId)),
  );
  return payouts.map(({ items, ...payout }) => {
    const lines = items.map((item) => ({
      orderId: item.orderId,
      orderNumber: item.order.orderNumber,
      gross: item.amount,
      discount: discounts.byOrder.get(item.orderId) ?? null,
      commission: item.commission,
      net: item.net,
    }));
    const linesNet = lines.reduce((sum, line) => sum.add(line.net), ZERO);
    const difference = lines.length ? payout.amount.sub(linesNet.sub(payout.receivableDeducted)) : ZERO;
    return { ...payout, lines, linesNet, difference };
  });
}
