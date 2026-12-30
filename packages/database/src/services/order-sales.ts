import { Prisma } from "@prisma/client";

/**
 * An order that was sold: paid, or paid and then returned in full. Refunds are
 * netted separately, so a returned order stays among the sales it is netted from
 * (dropping it as well would take the refund off twice).
 */
export const SOLD_ORDER_WHERE = {
  OR: [{ paymentStatus: "PAID" }, { paymentStatus: "REFUNDED", status: "RETURNED" }],
} satisfies Prisma.OrderWhereInput;

/** SOLD_ORDER_WHERE for raw SQL over an "Order" aliased `o`. */
export const SOLD_ORDER_SQL = Prisma.sql`(o."paymentStatus" = 'PAID' OR (o."paymentStatus" = 'REFUNDED' AND o.status = 'RETURNED'))`;
