import { Prisma, type Currency } from "@prisma/client";
import { db } from "../index";
import { getSellerPendingPayouts } from "./seller-receivables";
import { BUYER_DOCUMENTS } from "./zatca-issuance";

type CurrencyAmount = { currency: Currency; amount: Prisma.Decimal };

/** Order lines that count as a seller's sales; fully returned orders stay in so their refunds net them to zero. */
export const SELLER_SALES_LINE_WHERE = (sellerId: string): Prisma.OrderItemWhereInput => ({
  sellerId,
  status: { not: "CANCELLED" },
  order: {
    status: { notIn: ["CANCELLED", "PENDING_PAYMENT"] },
    OR: [{ paymentStatus: "PAID" }, { paymentStatus: "REFUNDED", status: "RETURNED" }],
  },
});

/** The seller's issued invoices and credit notes: the rows of the tax document export. */
export const SELLER_TAX_DOCUMENT_WHERE = (sellerId: string): Prisma.ZatcaDocumentWhereInput => ({
  ...BUYER_DOCUMENTS,
  supplierKey: sellerId,
  isTest: false,
});

/**
 * What completed refunds took off each of this seller's order lines. A refund is
 * split by value over the lines its return lists, or over all the seller's lines
 * on the order when it lists none (legacy rows), to the cent, so the lines add up
 * to the refunds exactly.
 */
export async function getSellerRefundedByLine(sellerId: string) {
  const refunds = await db.refund.findMany({
    where: { status: "COMPLETED", returnRequest: { sellerId } },
    select: {
      amount: true,
      returnRequest: {
        select: {
          items: {
            where: { orderItem: { status: { not: "CANCELLED" } } },
            orderBy: { orderItemId: "asc" },
            select: { orderItemId: true, grossAmount: true },
          },
          order: {
            select: {
              items: { where: { sellerId, status: { not: "CANCELLED" } }, orderBy: { id: "asc" }, select: { id: true, total: true } },
            },
          },
        },
      },
    },
  });

  const refunded = new Map<string, Prisma.Decimal>();
  const zero = new Prisma.Decimal(0);
  for (const { amount, returnRequest } of refunds) {
    const listed = returnRequest!.items.map((item) => ({ id: item.orderItemId, value: item.grossAmount }));
    const lines = listed.length
      ? listed
      : returnRequest!.order.items.map((item) => ({ id: item.id, value: item.total }));
    const whole = lines.reduce((sum, line) => sum.plus(line.value), zero);
    if (whole.lte(0)) continue;
    let seen = zero;
    let given = zero;
    for (const line of lines) {
      seen = seen.plus(line.value);
      const upTo = amount.times(seen).dividedBy(whole).toDecimalPlaces(2);
      refunded.set(line.id, (refunded.get(line.id) ?? zero).plus(upTo.minus(given)));
      given = upTo;
    }
  }
  return refunded;
}

/**
 * The seller reports' headline figures, computed by the database over every row
 * rather than over the capped lists the page shows. Money is per currency and
 * never added across currencies.
 */
export async function getSellerReportTotals(sellerId: string) {
  // Same order set as SELLER_SALES_LINE_WHERE.
  const salesOrders = Prisma.sql`o.status NOT IN ('CANCELLED', 'PENDING_PAYMENT')
    AND (o."paymentStatus" = 'PAID' OR (o."paymentStatus" = 'REFUNDED' AND o.status = 'RETURNED'))`;
  const [sales, salesRefunds, salesLineCount, refunds, returnCount, commissions, commissionCount, pendingPayoutByCurrency, payoutCount, invoiceCount] =
    await Promise.all([
      db.$queryRaw<CurrencyAmount[]>(Prisma.sql`
        SELECT o.currency::text AS currency, SUM(i.total) AS amount
        FROM "OrderItem" i JOIN "Order" o ON o.id = i."orderId"
        WHERE i."sellerId" = ${sellerId} AND i.status <> 'CANCELLED' AND ${salesOrders}
        GROUP BY o.currency`),
      // Summed apart from the lines so the join cannot multiply line totals.
      db.$queryRaw<CurrencyAmount[]>(Prisma.sql`
        SELECT o.currency::text AS currency, SUM(f.amount) AS amount
        FROM "Refund" f
        JOIN "ReturnRequest" r ON r.id = f."returnRequestId"
        JOIN "Order" o ON o.id = r."orderId"
        WHERE r."sellerId" = ${sellerId} AND f.status = 'COMPLETED' AND ${salesOrders}
        GROUP BY o.currency`),
      db.orderItem.count({ where: SELLER_SALES_LINE_WHERE(sellerId) }),
      db.$queryRaw<CurrencyAmount[]>`
        SELECT o.currency::text AS currency, SUM(f.amount) AS amount
        FROM "Refund" f
        JOIN "ReturnRequest" r ON r.id = f."returnRequestId"
        JOIN "Order" o ON o.id = r."orderId"
        WHERE r."sellerId" = ${sellerId} AND f.status = 'COMPLETED'
        GROUP BY o.currency`,
      db.returnRequest.count({ where: { sellerId } }),
      db.commission.groupBy({ by: ["currency"], where: { sellerId }, _sum: { amount: true } }),
      db.commission.count({ where: { sellerId } }),
      getSellerPendingPayouts(sellerId),
      db.sellerPayout.count({ where: { sellerId } }),
      db.zatcaDocument.count({ where: SELLER_TAX_DOCUMENT_WHERE(sellerId) }),
    ]);

  const byCurrency = (rows: CurrencyAmount[]) => [...rows].sort((a, b) => a.currency.localeCompare(b.currency));
  const zero = new Prisma.Decimal(0);
  const summed = (rows: Array<{ currency: Currency; _sum: { amount: Prisma.Decimal | null } }>) =>
    byCurrency(rows.map((row) => ({ currency: row.currency, amount: row._sum.amount ?? zero })));
  const refundedSales = new Map(salesRefunds.map((row) => [row.currency, row.amount]));

  return {
    salesByCurrency: byCurrency(sales).map((row) => ({
      currency: row.currency,
      amount: row.amount.minus(refundedSales.get(row.currency) ?? zero),
    })),
    salesLineCount,
    refundsByCurrency: byCurrency(refunds),
    returnCount,
    commissionByCurrency: summed(commissions),
    commissionCount,
    pendingPayoutByCurrency,
    payoutCount,
    invoiceCount,
  };
}
