import { Prisma } from "@prisma/client";
import { db } from "../client";
import { lockUserCommerceRows, requireCurrentCompanyActor } from "./checkout-invariants";

export type CustomerReturnSelection = { orderItemId: string; quantity: number };
const money = (value: number) => Number(value.toFixed(2));

function nextReturnNumber() {
  return `RET-${new Date().getFullYear()}-${Date.now().toString(36).toUpperCase()}-${Math.floor(1000 + Math.random() * 9000)}`;
}

/** Create seller-isolated return requests for exactly the lines and quantities selected by the buyer. */
export async function createCustomerReturnRequests(input: {
  userId: string;
  orderId: string;
  reason: string;
  selections: CustomerReturnSelection[];
}) {
  if (input.selections.length === 0) throw new Error("RETURN_ITEMS_REQUIRED");
  const ids = input.selections.map((selection) => selection.orderItemId);
  if (new Set(ids).size !== ids.length) throw new Error("RETURN_ITEMS_DUPLICATE");

  return db.$transaction(async (tx) => {
    await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${`buyer-return:${input.orderId}`}))`);
    const ownership = await tx.order.findUnique({
      where: { id: input.orderId },
      select: { id: true, userId: true, type: true, companyId: true },
    });
    if (!ownership) throw new Error("RETURN_ORDER_NOT_FOUND");

    // A B2C order belongs to the individual who placed it. A B2B order belongs
    // to its company, so the placing user's id is never authority by itself:
    // re-read durable membership under the same commerce lock as revocation.
    if (ownership.type === "B2C") {
      if (ownership.userId !== input.userId || ownership.companyId !== null) {
        throw new Error("RETURN_ORDER_NOT_FOUND");
      }
      // A session can outlive suspension or erasure. Share the account fence
      // with those writers and resolve authority inside the return transaction.
      await lockUserCommerceRows(tx, [input.userId]);
      const actor = await tx.user.findUnique({
        where: { id: input.userId },
        select: { status: true, deletedAt: true },
      });
      if (!actor || actor.status !== "ACTIVE" || actor.deletedAt) {
        throw new Error("RETURN_BUYER_AUTHORITY_REQUIRED");
      }
    } else if (ownership.type === "B2B" && ownership.companyId) {
      try {
        await requireCurrentCompanyActor(tx, {
          companyId: ownership.companyId,
          actorId: input.userId,
        });
      } catch (error) {
        if (error instanceof Error && error.message === "An active current company membership is required") {
          throw new Error("RETURN_COMPANY_MEMBERSHIP_REQUIRED");
        }
        throw error;
      }
    } else {
      throw new Error("RETURN_ORDER_NOT_FOUND");
    }

    const order = await tx.order.findFirst({
      where: ownership.type === "B2B"
        ? { id: input.orderId, type: "B2B", companyId: ownership.companyId }
        : { id: input.orderId, type: "B2C", companyId: null, userId: input.userId },
      include: {
        items: {
          where: { id: { in: ids } },
          select: { id: true, sellerId: true, quantity: true, total: true, vatAmount: true, status: true },
        },
        returnRequests: {
          where: { status: { not: "REJECTED" } },
          select: { sellerId: true, items: { select: { orderItemId: true, quantity: true, grossAmount: true, vatAmount: true } } },
        },
      },
    });
    if (!order) throw new Error("RETURN_ORDER_NOT_FOUND");
    // Delivery is per line: another seller's undelivered lines must not hold this
    // one back. A closed order still refuses every line.
    if (["CANCELLED", "REFUNDED", "RETURNED"].includes(order.status)) throw new Error("RETURN_ORDER_NOT_DELIVERED");
    if (order.items.length !== ids.length) throw new Error("RETURN_ITEM_NOT_FOUND");
    // The aggregate alone is insufficient for legacy/partially closed orders.
    // Cancelled, already refunded, or returned lines cannot authorize a refund.
    if (order.items.some((item) => ["CONFIRMED", "PROCESSING", "SHIPPED", "OUT_FOR_DELIVERY"].includes(item.status))) {
      throw new Error("RETURN_ORDER_NOT_DELIVERED");
    }
    if (order.items.some((item) => item.status !== "DELIVERED")) throw new Error("RETURN_ITEM_NOT_FOUND");

    // Both in-flight and refunded units are consumed. Rejected requests release
    // their units. Read and create under the order lock to prevent over-claims.
    const claimed = new Map<string, { quantity: number; gross: number; vat: number }>();
    for (const request of order.returnRequests) {
      // Legacy unitemized requests authorize a seller-wide refund. Without
      // line quantities, conservatively retain that claim until rejected.
      const claimedItems = request.items.length ? request.items : order.items
        .filter((item) => item.sellerId === request.sellerId)
        .map((item) => ({ orderItemId: item.id, quantity: item.quantity, grossAmount: item.total, vatAmount: item.vatAmount }));
      for (const item of claimedItems) {
        const prior = claimed.get(item.orderItemId) ?? { quantity: 0, gross: 0, vat: 0 };
        claimed.set(item.orderItemId, {
          quantity: prior.quantity + item.quantity,
          gross: prior.gross + Number(item.grossAmount),
          vat: prior.vat + Number(item.vatAmount),
        });
      }
    }
    const selectedBySeller = new Map<string, Array<{
      orderItemId: string;
      quantity: number;
      netAmount: number;
      vatAmount: number;
      grossAmount: number;
    }>>();
    for (const selection of input.selections) {
      if (!Number.isInteger(selection.quantity) || selection.quantity <= 0) throw new Error("RETURN_QUANTITY_INVALID");
      const item = order.items.find((candidate) => candidate.id === selection.orderItemId)!;
      if (selection.quantity > item.quantity) throw new Error("RETURN_QUANTITY_EXCEEDS_PURCHASED");
      const prior = claimed.get(item.id) ?? { quantity: 0, gross: 0, vat: 0 };
      if (selection.quantity > item.quantity - prior.quantity) {
        throw new Error("RETURN_QUANTITY_ALREADY_RETURNED");
      }
      // Round the running total, not each slice: slices rounded on their own
      // can add up to more than the line was sold for. This way the last units
      // take exactly what is left.
      const units = prior.quantity + selection.quantity;
      const grossAmount = money(Math.max(0, money(Number(item.total) * units / item.quantity) - prior.gross));
      const vatAmount = Math.min(grossAmount, money(Math.max(0, money(Number(item.vatAmount) * units / item.quantity) - prior.vat)));
      const netAmount = money(grossAmount - vatAmount);
      const entries = selectedBySeller.get(item.sellerId) ?? [];
      entries.push({ orderItemId: item.id, quantity: selection.quantity, netAmount, vatAmount, grossAmount });
      selectedBySeller.set(item.sellerId, entries);
    }

    const created = [];
    for (const [sellerId, selections] of selectedBySeller) {
      const refundAmount = money(selections.reduce((sum, selection) => sum + selection.grossAmount, 0));
      const request = await tx.returnRequest.create({
        data: {
          returnNumber: nextReturnNumber(),
          orderId: order.id,
          sellerId,
          reason: input.reason,
          status: "REQUESTED",
          refundAmount,
          items: { create: selections },
        },
      });
      await tx.auditLog.create({
        data: {
          actorId: input.userId,
          sellerId,
          entityType: "ReturnRequest",
          entityId: request.id,
          action: "CREATE",
          after: { orderId: order.id, status: request.status, source: "CUSTOMER_REQUEST", selections, refundAmount },
        },
      });
      created.push(request);
    }
    return created;
  });
}
