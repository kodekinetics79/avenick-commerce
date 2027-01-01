import { randomUUID } from "node:crypto";
import { AuditAction, Prisma } from "@prisma/client";
import { db } from "../index";
import { requireCurrentSellerActor } from "./checkout-invariants";
import { canAdvanceShipment } from "./shipment-policy";
import { advanceSellerOrderItemsInTx } from "./seller-fulfillment";

const NEXT: Record<string, "PICKED_UP" | "IN_TRANSIT" | "OUT_FOR_DELIVERY" | "DELIVERED"> = {
  PENDING: "PICKED_UP", PICKED_UP: "IN_TRANSIT", IN_TRANSIT: "OUT_FOR_DELIVERY", OUT_FOR_DELIVERY: "DELIVERED",
};

/**
 * Update manually entered carrier details; reject stale edits. Before pickup they
 * can be changed. After it, a blank can be filled in until delivery, and what was
 * recorded stays.
 */
export async function updateSellerShipmentDetails(input: {
  id: string; sellerId: string; actorId: string;
  carrier: string; trackingNumber: string;
  expectedCarrier: string | null; expectedTrackingNumber: string | null;
  expectedUpdatedAt: string;
}) {
  const carrier = input.carrier.trim() || null;
  const trackingNumber = input.trackingNumber.trim() || null;
  if ((carrier?.length ?? 0) > 100 || (trackingNumber?.length ?? 0) > 100) {
    throw new Error("Carrier or tracking number is too long");
  }
  return db.$transaction(async (tx) => {
    await requireCurrentSellerActor(tx, input.actorId, input.sellerId, "shipments.manage");
    const identity = await tx.shipment.findFirst({ where: { id: input.id, sellerId: input.sellerId }, select: { orderId: true } });
    if (!identity) throw new Error("Shipment not found");
    await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${`seller-fulfillment:${identity.orderId}`}))`);
    await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${`shipment-transition:${input.id}`}))`);
    const shipment = await tx.shipment.findFirst({ where: { id: input.id, sellerId: input.sellerId }, include: {
      order: { select: { status: true, items: { where: { sellerId: input.sellerId, status: { not: "RETURNED" } }, select: { status: true } } } },
    } });
    if (!shipment) throw new Error("Shipment not found");
    const active = ["CONFIRMED", "PROCESSING", "SHIPPED", "OUT_FOR_DELIVERY", "DELIVERED"];
    const closed = "Recorded shipment details can only be changed before pickup, and missing ones added before delivery, on an active order";
    if (shipment.status === "DELIVERED" || !active.includes(shipment.order.status) ||
        shipment.order.items.length === 0 || shipment.order.items.some((item) => !active.includes(item.status))) {
      throw new Error(closed);
    }
    if (shipment.updatedAt.toISOString() !== input.expectedUpdatedAt || shipment.carrier !== input.expectedCarrier || shipment.trackingNumber !== input.expectedTrackingNumber) {
      throw new Error("Shipment details have changed; refresh and try again");
    }
    if (carrier === shipment.carrier && trackingNumber === shipment.trackingNumber) return;
    if (shipment.status !== "PENDING" && ((shipment.carrier && carrier !== shipment.carrier) ||
        (shipment.trackingNumber && trackingNumber !== shipment.trackingNumber))) {
      throw new Error(closed);
    }
    // Prisma timestamps have millisecond precision. Force a strictly newer
    // version even when two serialized edits happen within the same millisecond.
    const updatedAt = new Date(Math.max(Date.now(), shipment.updatedAt.getTime() + 1));
    await tx.shipment.update({ where: { id: input.id }, data: { carrier, trackingNumber, updatedAt } });
    await tx.auditLog.create({ data: {
      actorId: input.actorId, sellerId: input.sellerId, entityType: "Shipment", entityId: input.id,
      action: AuditAction.UPDATE,
      before: { carrier: shipment.carrier, trackingNumber: shipment.trackingNumber },
      after: { carrier, trackingNumber },
    } });
  });
}

export async function advanceSellerShipment(input: { id: string; sellerId: string; actorId: string; expectedStatus: string; occurredAt?: string }) {
  return db.$transaction(async (tx) => {
    await requireCurrentSellerActor(tx, input.actorId, input.sellerId, input.expectedStatus === "PICKED_UP" ? "shipments.manage" : ["shipments.manage", "orders.fulfill"]);
    const identity = await tx.shipment.findFirst({ where: { id: input.id, sellerId: input.sellerId }, select: { orderId: true } });
    if (!identity) throw new Error("Shipment not found");
    await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${`seller-fulfillment:${identity.orderId}`}))`);
    await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${`shipment-transition:${input.id}`}))`);
    const sh = await tx.shipment.findFirst({ where: { id: input.id, sellerId: input.sellerId }, include: {
      order: { select: { status: true, createdAt: true, items: { where: { sellerId: input.sellerId }, select: { status: true } } } },
    } });
    if (!sh) throw new Error("Shipment not found");
    if (sh.status !== input.expectedStatus) throw new Error("Shipment has changed; refresh and try again");
    const next = NEXT[sh.status];
    if (!next) return identity.orderId;
    if (!canAdvanceShipment(next, sh.order.status, sh.order.items.map((item) => item.status))) {
      throw new Error("Shipment and order stages are incompatible");
    }
    let eventTime: Date | undefined;
    if (next === "PICKED_UP" || next === "DELIVERED") {
      if (!input.occurredAt || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(input.occurredAt)) {
        throw new Error("Invalid event time");
      }
      eventTime = new Date(input.occurredAt);
      if (!Number.isFinite(eventTime.getTime()) || eventTime.toISOString() !== input.occurredAt ||
          eventTime.getTime() > Date.now() || Math.floor(eventTime.getTime() / 1000) < Math.floor(sh.order.createdAt.getTime() / 1000) ||
          (next === "DELIVERED" && sh.shippedAt && eventTime < sh.shippedAt)) {
        throw new Error("Invalid event time");
      }
    }
    await tx.shipment.update({ where: { id: input.id }, data: {
      status: next,
      ...(next === "PICKED_UP" ? { shippedAt: eventTime } : {}),
      ...(next === "DELIVERED" ? { deliveredAt: eventTime } : {}),
    } });
    const orderStatus = next === "PICKED_UP" ? "SHIPPED" : next === "OUT_FOR_DELIVERY" ? "OUT_FOR_DELIVERY" : next === "DELIVERED" ? "DELIVERED" : undefined;
    if (orderStatus) {
      await advanceSellerOrderItemsInTx(tx, { orderId: identity.orderId, sellerId: input.sellerId, actorId: input.actorId, status: orderStatus });
    }
    await tx.shipmentEvent.create({ data: {
      shipmentId: input.id, status: next, note: `Marked ${next.replace(/_/g, " ").toLowerCase()} by seller user ${input.actorId}`,
    } });
    await tx.auditLog.create({ data: {
      actorId: input.actorId, sellerId: input.sellerId, entityType: "Shipment", entityId: input.id,
      action: AuditAction.STATUS_CHANGE, before: { status: sh.status }, after: { status: next, ...(eventTime ? { occurredAt: eventTime.toISOString() } : {}) },
    } });
    return identity.orderId;
  });
}

/** Lines can be marked shipped without a shipment; the late record starts at the stage they reached. */
const LATE_STATUS = [["SHIPPED", "PICKED_UP"], ["OUT_FOR_DELIVERY", "OUT_FOR_DELIVERY"], ["DELIVERED", "DELIVERED"]] as const;

/**
 * Creates one shipment for all of this seller's lines on an order: pending before
 * the lines ship, or, when they are already marked shipped, at the stage reached
 * (with a carrier or tracking number, and without inventing event times).
 * Shipment has no line allocations; partial shipments are deliberately unsupported.
 * Creation records carrier facts only and does not consume inventory or advance the order.
 */
export async function createSellerShipment(input: {
  orderId: string;
  sellerId: string;
  actorId: string;
  carrier?: string;
  trackingNumber?: string;
}) {
  const carrier = input.carrier?.trim() || null;
  const trackingNumber = input.trackingNumber?.trim() || null;
  if ((carrier?.length ?? 0) > 100 || (trackingNumber?.length ?? 0) > 100) {
    throw new Error("Carrier or tracking number is too long");
  }

  return db.$transaction(async (tx) => {
    await requireCurrentSellerActor(tx, input.actorId, input.sellerId, "shipments.manage");
    // Same order fence as seller fulfillment: eligibility cannot be checked
    // against a stale state while an order's seller lines advance concurrently.
    await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${`seller-fulfillment:${input.orderId}`}))`);
    const order = await tx.order.findFirst({
      where: { id: input.orderId, items: { some: { sellerId: input.sellerId } } },
      // Returned lines need no carrier facts and must not block the others'.
      select: { status: true, items: { where: { sellerId: input.sellerId, status: { not: "RETURNED" } }, select: { status: true } } },
    });
    if (!order) throw new Error("Order not found");

    const existing = await tx.shipment.findFirst({ where: { orderId: input.orderId, sellerId: input.sellerId } });
    if (existing) {
      if (existing.carrier !== carrier || existing.trackingNumber !== trackingNumber) {
        throw new Error("A shipment already exists for this seller and order");
      }
      return existing;
    }
    const erpState = await tx.orderIntegrationState.findFirst({
      where: { orderId: input.orderId },
      select: { tenantKey: true, system: true },
      orderBy: { updatedAt: "desc" },
    });
    if (erpState) {
      await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${`erp-state:${erpState.tenantKey}:${input.orderId}:${erpState.system}`}))`);
    }
    const erpCurrent = erpState
      ? await tx.orderIntegrationState.findFirst({
          where: { tenantKey: erpState.tenantKey, orderId: input.orderId, system: erpState.system },
          select: { state: true },
        })
      : null;
    if (erpCurrent && erpCurrent.state !== "ACCEPTED") {
      throw new Error(
        erpCurrent.state === "REJECTED"
          ? "Order is not eligible for a new shipment: the ERP system rejected it"
          : "Order is not eligible for a new shipment: the ERP system has not accepted it",
      );
    }
    const unshipped = order.items.every((item) => ["CONFIRMED", "PROCESSING"].includes(item.status));
    const late = order.items.every((item) => LATE_STATUS.some(([line]) => line === item.status))
      ? LATE_STATUS.find(([line]) => order.items.some((item) => item.status === line))?.[1]
      : undefined;
    if (!["CONFIRMED", "PROCESSING", "SHIPPED", "OUT_FOR_DELIVERY", "DELIVERED"].includes(order.status) ||
        order.items.length === 0 || (!unshipped && !late)) {
      throw new Error("Order lines are not eligible for a new shipment");
    }
    if (late && !carrier && !trackingNumber) {
      throw new Error("Order lines are not eligible for a new shipment without a carrier or tracking number");
    }
    const status = late ?? "PENDING";

    const shipment = await tx.shipment.create({ data: {
      shipmentNumber: `SHP-${randomUUID()}`,
      orderId: input.orderId,
      sellerId: input.sellerId,
      carrier,
      trackingNumber,
      status,
      events: { create: { status } },
    } });
    await tx.auditLog.create({ data: {
      actorId: input.actorId, sellerId: input.sellerId, entityType: "Shipment", entityId: shipment.id,
      action: AuditAction.CREATE,
      after: { orderId: input.orderId, status, carrier, trackingNumber },
    } });
    return shipment;
  });
}
