import { AuditAction, Prisma, type OrderStatus } from "@prisma/client";
import { db } from "../index";
import { shipmentFulfillmentRank, ShipmentFulfillmentRequiredError } from "./shipment-fulfillment-guard";
import { inventoryStockIdentityWhere, lockInventoryStockRows, requireCurrentSellerActor } from "./checkout-invariants";

const SELLER_FULFILLMENT: OrderStatus[] = [
  "CONFIRMED",
  "PROCESSING",
  "SHIPPED",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
];
const RANK = new Map(SELLER_FULFILLMENT.map((status, index) => [status, index]));

function rank(status: OrderStatus) {
  return RANK.get(status) ?? -1;
}

/**
 * Whether the order is released for this seller to fulfil: the order and line
 * states advanceSellerOrderItems accepts. Until then (and once cancelled) the
 * seller has no use for the buyer's delivery details.
 */
export const isReleasedToSeller = (orderStatus: OrderStatus, ownLines: Array<{ status: OrderStatus }>) =>
  SELLER_FULFILLMENT.includes(orderStatus) && ownLines.some((line) => SELLER_FULFILLMENT.includes(line.status));

/**
 * This seller's lines waiting to be shipped: not yet shipped, on an order that
 * is released for fulfilment (the same order states advanceSellerOrderItems
 * accepts). Lines default to CONFIRMED before payment, so the line status alone
 * is not enough. The dashboard count and the list it links to both use this.
 */
export const SELLER_LINES_TO_FULFIL_WHERE = (sellerId: string): Prisma.OrderItemWhereInput => ({
  sellerId,
  status: { in: ["CONFIRMED", "PROCESSING"] },
  order: { status: { in: SELLER_FULFILLMENT } },
});

/** Oldest first, so the longest-waiting line is at the top. `total` covers every line, not just the page. */
export async function getSellerLinesToFulfil(sellerId: string, limit = 200) {
  const where = SELLER_LINES_TO_FULFIL_WHERE(sellerId);
  const [lines, total] = await Promise.all([
    db.orderItem.findMany({
      where,
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: limit,
      select: {
        id: true,
        sku: true,
        nameEn: true,
        nameAr: true,
        quantity: true,
        status: true,
        order: { select: { id: true, orderNumber: true, createdAt: true } },
      },
    }),
    db.orderItem.count({ where }),
  ]);
  return { lines, total };
}

/**
 * Advance only one seller's lines inside a marketplace order. The parent order
 * is derived from the least-advanced seller line, so a single seller can never
 * declare another seller's items shipped/delivered.
 */
export type SellerFulfillmentInput = {
  orderId: string;
  sellerId: string;
  status: Extract<OrderStatus, "CONFIRMED" | "PROCESSING" | "SHIPPED" | "OUT_FOR_DELIVERY" | "DELIVERED">;
  actorId: string;
  message?: string;
  afterActorLock?: () => Promise<void>;
};

export async function advanceSellerOrderItems(input: SellerFulfillmentInput) {
  return db.$transaction((tx) => advanceSellerOrderItemsInTx(tx, input));
}

/** Caller owns the transaction; actor, order and stock fences are still enforced. */
export async function advanceSellerOrderItemsInTx(tx: Prisma.TransactionClient, input: SellerFulfillmentInput) {
  if (!SELLER_FULFILLMENT.includes(input.status)) throw new Error("Unsupported seller fulfillment status");
    await requireCurrentSellerActor(tx, input.actorId, input.sellerId, "orders.fulfill");
    await input.afterActorLock?.();
    await tx.$executeRaw(
      Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${`seller-fulfillment:${input.orderId}`}))`,
    );

    const order = await tx.order.findUnique({
      where: { id: input.orderId },
      include: { items: true },
    });
    if (!order) throw new Error("Order not found");
    if (!SELLER_FULFILLMENT.includes(order.status)) {
      throw new Error(`Order is not released for seller fulfillment (${order.status})`);
    }
    // ERP acceptance is a commercial release gate, not only a shipment-record
    // gate. The bulk action and direct service call must both stop before stock
    // is consumed when the provider has terminally rejected this order.
    const erpState = await tx.orderIntegrationState.findFirst({
      where: { orderId: order.id },
      select: { tenantKey: true, system: true, state: true },
      orderBy: { updatedAt: "desc" },
    });
    if (erpState) {
      await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${`erp-state:${erpState.tenantKey}:${order.id}:${erpState.system}`}))`);
    }
    const erpCurrent = erpState
      ? await tx.orderIntegrationState.findFirst({
          where: { tenantKey: erpState.tenantKey, orderId: order.id, system: erpState.system },
          select: { state: true },
        })
      : null;
    if (erpCurrent && erpCurrent.state !== "ACCEPTED") {
      throw new Error(
        erpCurrent.state === "REJECTED"
          ? "Order is not eligible for seller fulfillment: the ERP system rejected it"
          : "Order is not eligible for seller fulfillment: the ERP system has not accepted it",
      );
    }

    const ownItems = order.items.filter((item) => item.sellerId === input.sellerId);
    if (ownItems.length === 0) throw new Error("Order does not contain items for this seller");
    // A returned line has finished its journey: it neither moves nor holds the
    // rest back. With nothing else left, the per-line check below refuses.
    const inFlight = ownItems.filter((item) => item.status !== "RETURNED");
    const sellerItems = inFlight.length ? inFlight : ownItems;

    const targetRank = rank(input.status);
    const shipments = await tx.shipment.findMany({ where: { orderId: order.id, sellerId: input.sellerId }, select: { status: true } });
    if (sellerItems.some((item) => targetRank > rank(item.status)) &&
        shipments.some((shipment) => targetRank > shipmentFulfillmentRank(shipment.status))) {
      throw new ShipmentFulfillmentRequiredError();
    }
    for (const item of sellerItems) {
      const currentRank = rank(item.status);
      if (currentRank < 0) throw new Error(`Line ${item.sku} is not in a seller-fulfillment state`);
      if (targetRank < currentRank) {
        throw new Error(`Cannot move ${item.sku} backward from ${item.status} to ${input.status}`);
      }
    }

    // Reservation is consumed once, when each seller line first crosses from a
    // pre-shipment state into SHIPPED or beyond.
    //
    // The advisory lock taken above is keyed on the ORDER, so it only serialises
    // two requests against the same order. Two *different* orders that share a
    // SKU take different order keys, so without a stock-level fence both could
    // read the same reservedQty and both decrement it — driving qty and
    // reservedQty negative and shipping more units than were ever reserved. It
    // would also race adjustInventory and checkout, which fence on
    // `inventory-stock:<id>`. Take that same fence here, for every line up front
    // and in the sorted order lockInventoryStockRows imposes, so concurrent
    // fulfilments serialise instead of deadlocking against each other.
    const shippingItems = sellerItems.filter(
      (item) => rank(item.status) < rank("SHIPPED") && targetRank >= rank("SHIPPED"),
    );

    if (shippingItems.length > 0) {
      const fenced = await tx.inventoryStock.findMany({
        where: {
          OR: shippingItems.map((item) => inventoryStockIdentityWhere(item.productId, item.variantId)),
        },
        select: { id: true },
      });
      await lockInventoryStockRows(tx, fenced.map((row) => row.id));
    }

    for (const item of shippingItems) {
      let remaining = item.quantity;
      // Re-read under the fence: values read before the lock may be stale.
      const rows = await tx.inventoryStock.findMany({
        where: inventoryStockIdentityWhere(item.productId, item.variantId),
        orderBy: { updatedAt: "asc" },
      });
      for (const stock of rows) {
        if (remaining <= 0) break;
        const take = Math.min(remaining, stock.reservedQty);
        if (take <= 0) continue;
        // Compare-and-set against the exact row this decision was made from,
        // matching the reservation path in orders.ts. Any writer that reached
        // the row without the fence makes count 0, and the decrement is skipped
        // rather than applied to a value that has since moved.
        const { count } = await tx.inventoryStock.updateMany({
          where: { id: stock.id, qty: stock.qty, reservedQty: stock.reservedQty },
          data: { reservedQty: { decrement: take }, qty: { decrement: take } },
        });
        if (count !== 1) continue;
        await tx.inventoryMovement.create({
          data: {
            stockId: stock.id,
            type: "OUT",
            qty: take,
            reference: order.orderNumber,
            notes: `Seller line ${item.sku} shipped — reservation consumed`,
            createdBy: input.actorId,
          },
        });
        remaining -= take;
      }
      if (remaining > 0) {
        throw new Error(`Reserved inventory is incomplete for ${item.sku}; fulfillment was not applied`);
      }
    }

    await tx.orderItem.updateMany({
      where: { orderId: order.id, sellerId: input.sellerId, status: { not: "RETURNED" } },
      data: { status: input.status },
    });

    const refreshed = await tx.orderItem.findMany({
      where: { orderId: order.id, status: { not: "RETURNED" } },
      select: { status: true },
    });
    const fulfillmentRanks = refreshed.map((item) => rank(item.status));
    const allFulfillmentStates = fulfillmentRanks.every((value) => value >= 0);
    const aggregateStatus = allFulfillmentStates
      ? SELLER_FULFILLMENT[Math.min(...fulfillmentRanks)]!
      : order.status;

    let updatedOrder = order;
    if (aggregateStatus !== order.status) {
      updatedOrder = await tx.order.update({
        where: { id: order.id },
        data: { status: aggregateStatus },
        include: { items: true },
      });
      await tx.orderStatusHistory.create({
        data: {
          orderId: order.id,
          status: aggregateStatus,
          message: input.message ?? `Seller fulfillment aggregate advanced to ${aggregateStatus}`,
          actorId: input.actorId,
        },
      });
    }

    // A serialized retry is a no-op, not a second status change.
    if (sellerItems.some((item) => item.status !== input.status)) await tx.auditLog.create({
      data: {
        actorId: input.actorId,
        sellerId: input.sellerId,
        entityType: "OrderSellerFulfillment",
        entityId: order.id,
        action: AuditAction.STATUS_CHANGE,
        before: { sellerId: input.sellerId, lineStatuses: sellerItems.map((item) => ({ id: item.id, sku: item.sku, status: item.status })) },
        after: { sellerId: input.sellerId, lineStatus: input.status, aggregateOrderStatus: aggregateStatus },
      },
    });

    return updatedOrder;
}
