import type { OrderStatus, Prisma } from "@prisma/client";
import { db } from "../client";

/**
 * Order.status is the least-advanced line across every seller, so it can describe
 * somebody else's progress. A seller is shown the state of their own lines; the
 * order's status wins only where the lines say nothing about it.
 */
const PROGRESS: OrderStatus[] = ["CONFIRMED", "PROCESSING", "SHIPPED", "OUT_FOR_DELIVERY", "DELIVERED"];
/** Not released to fulfilment: lines default to CONFIRMED before any payment. */
const UNPAID: OrderStatus[] = ["PENDING_PAYMENT", "PAYMENT_CONFIRMED"];
/** Order-level closures that may never have been written to the lines. */
const CLOSED: OrderStatus[] = ["CANCELLED", "REFUNDED", "RETURN_REQUESTED", "RETURNED"];
const NOT_STARTED: OrderStatus[] = ["CONFIRMED", "PROCESSING"];

export function sellerOrderStatus(orderStatus: OrderStatus, lines: Array<{ status: OrderStatus }>): OrderStatus {
  if (UNPAID.includes(orderStatus)) return orderStatus;
  const own = PROGRESS.find((status) => lines.some((line) => line.status === status)) ?? lines[0]?.status ?? orderStatus;
  return CLOSED.includes(orderStatus) && NOT_STARTED.includes(own) ? orderStatus : own;
}

/** The same rule as sellerOrderStatus, as a query, so filtering and paging agree with the label. */
function sellerStatusWhere(sellerId: string, status: OrderStatus): Prisma.OrderWhereInput {
  if (UNPAID.includes(status)) return { status };
  const step = PROGRESS.indexOf(status);
  if (step >= 0) {
    return {
      status: { notIn: NOT_STARTED.includes(status) ? [...UNPAID, ...CLOSED] : UNPAID },
      items: { some: { sellerId, status }, none: { sellerId, status: { in: PROGRESS.slice(0, step) } } },
    };
  }
  const fromLines: Prisma.OrderWhereInput = {
    status: { notIn: UNPAID },
    items: { some: { sellerId, status }, none: { sellerId, status: { in: PROGRESS } } },
  };
  return CLOSED.includes(status)
    ? { OR: [fromLines, { status, items: { some: { sellerId, status: { in: NOT_STARTED } } } }] }
    : fromLines;
}

/**
 * Seller-safe order projection. Never returns marketplace-wide order totals or
 * another seller's line items.
 */
export async function getSellerOrderProjections(
  sellerId: string,
  params: { page?: number; limit?: number; status?: OrderStatus },
) {
  const { page = 1, limit = 20, status } = params;
  const where: Prisma.OrderWhereInput = {
    items: { some: { sellerId } },
    ...(status ? { AND: sellerStatusWhere(sellerId, status) } : {}),
  };
  const [orders, total] = await Promise.all([
    db.order.findMany({
      where,
      skip: (page - 1) * limit,
      take: limit,
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        orderNumber: true,
        createdAt: true,
        currency: true,
        type: true,
        status: true,
        // Name only: a buyer's account email and phone are never shown to sellers.
        user: { select: { firstName: true, lastName: true } },
        company: { select: { nameEn: true, nameAr: true } },
        items: {
          where: { sellerId },
          include: { product: { include: { images: { where: { isPrimary: true }, take: 1 } } } },
        },
        // Marketplace history can contain another seller's free text and actor.
        // Only the aggregate milestone and its timestamp belong in this view.
        statusHistory: { orderBy: { createdAt: "desc" }, take: 1, select: { status: true, createdAt: true } },
      },
    }),
    db.order.count({ where }),
  ]);

  return {
    orders: orders.map((order) => ({
      ...order,
      status: sellerOrderStatus(order.status, order.items),
      subtotal: order.items.reduce((sum, item) => sum + Number(item.unitPrice) * item.quantity, 0),
      vatAmount: order.items.reduce((sum, item) => sum + Number(item.vatAmount), 0),
      total: order.items.reduce((sum, item) => sum + Number(item.total), 0),
    })),
    total,
    page,
    limit,
    totalPages: Math.ceil(total / limit),
  };
}
