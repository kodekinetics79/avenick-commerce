import { afterAll, beforeAll, expect, it } from "vitest";
import { db } from "../index";
import { advanceSellerShipment, createSellerShipment, updateSellerShipmentDetails } from "../services/seller-shipments";
import { integrationDbEnabled, integrationSuite } from "../testing/integration-db";

const run = integrationSuite();
const stamp = `${Date.now()}-${Math.floor(Math.random() * 100000)}`;
let ownerId = "", otherOwnerId = "", buyerId = "", sellerId = "", otherSellerId = "";
let categoryId = "", productId = "", orderId = "", blockedOrderId = "";
const advancedOrderIds: Record<string, string> = {};

beforeAll(async () => {
  if (!integrationDbEnabled()) return;
  const [owner, otherOwner, buyer] = await Promise.all([
    db.user.create({ data: { email: `ship-owner-${stamp}@test.invalid`, firstName: "A", lastName: "Owner", role: "SELLER_OWNER", status: "ACTIVE" } }),
    db.user.create({ data: { email: `ship-other-${stamp}@test.invalid`, firstName: "B", lastName: "Owner", role: "SELLER_OWNER", status: "ACTIVE" } }),
    db.user.create({ data: { email: `ship-buyer-${stamp}@test.invalid`, firstName: "Buyer", lastName: "Test", role: "CONSUMER", status: "ACTIVE" } }),
  ]);
  [ownerId, otherOwnerId, buyerId] = [owner.id, otherOwner.id, buyer.id];
  const [seller, otherSeller, category] = await Promise.all([
    db.sellerProfile.create({ data: { userId: ownerId, businessNameEn: "Shipment seller", crNumber: `SA-${stamp}`, type: "DISTRIBUTOR", country: "AE", city: "Dubai", status: "ACTIVE" } }),
    db.sellerProfile.create({ data: { userId: otherOwnerId, businessNameEn: "Other seller", crNumber: `SB-${stamp}`, type: "DISTRIBUTOR", country: "AE", city: "Dubai", status: "ACTIVE" } }),
    db.category.create({ data: { nameEn: stamp, nameAr: stamp, slug: `ship-${stamp}` } }),
  ]);
  [sellerId, otherSellerId, categoryId] = [seller.id, otherSeller.id, category.id];
  const product = await db.product.create({ data: { sellerId, categoryId, sku: `SHIP-${stamp}`, slug: `ship-${stamp}`, nameEn: "Shipment test", nameAr: "Shipment test", status: "ACTIVE" } });
  productId = product.id;
  async function makeOrder(number: string, status: "CONFIRMED" | "PENDING_PAYMENT") {
    return db.order.create({ data: { orderNumber: number, userId: buyerId, type: "B2C", status, currency: "AED", subtotal: 100, vatAmount: 5, total: 105, shippingAddress: {}, items: { create: { productId, sellerId, sku: product.sku, nameEn: product.nameEn, nameAr: product.nameAr, quantity: 1, unitPrice: 100, vatAmount: 5, total: 105, status: "CONFIRMED" } } } });
  }
  [orderId, blockedOrderId] = (await Promise.all([makeOrder(`SH-A-${stamp}`, "CONFIRMED"), makeOrder(`SH-B-${stamp}`, "PENDING_PAYMENT")])).map((order) => order.id);
  for (const status of ["SHIPPED", "OUT_FOR_DELIVERY", "DELIVERED"] as const) {
    const advanced = await makeOrder(`SH-${status}-${stamp}`, "CONFIRMED");
    advancedOrderIds[status] = advanced.id;
    await db.order.update({ where: { id: advanced.id }, data: { status } });
    await db.orderItem.updateMany({ where: { orderId: advanced.id }, data: { status } });
  }
});

afterAll(async () => {
  if (!integrationDbEnabled()) return;
  await db.auditLog.deleteMany({ where: { actorId: { in: [ownerId, otherOwnerId] } } });
  await db.order.deleteMany({ where: { id: { in: [orderId, blockedOrderId, ...Object.values(advancedOrderIds)] } } });
  await db.product.deleteMany({ where: { id: productId } });
  await db.category.deleteMany({ where: { id: categoryId } });
  await db.sellerProfile.deleteMany({ where: { id: { in: [sellerId, otherSellerId] } } });
  await db.user.deleteMany({ where: { id: { in: [ownerId, otherOwnerId, buyerId] } } });
});

run("seller shipment creation", () => {
  it.each(["SHIPPED", "OUT_FOR_DELIVERY", "DELIVERED"] as const)("allows recording tracking for %s lines without inventing carrier events", async (status) => {
    const advancedOrderId = advancedOrderIds[status]!;
    const input = { orderId: advancedOrderId, sellerId, actorId: ownerId, carrier: "Carrier", trackingNumber: "LATE-1" };
    await expect(createSellerShipment({ ...input, sellerId: otherSellerId, actorId: otherOwnerId })).rejects.toThrow(/order not found/i);
    await db.orderItem.updateMany({ where: { orderId: advancedOrderId }, data: { status: "CANCELLED" } });
    await expect(createSellerShipment(input)).rejects.toThrow(/not eligible/i);
    await db.orderItem.updateMany({ where: { orderId: advancedOrderId }, data: { status } });
    const [first, retry] = await Promise.all([createSellerShipment(input), createSellerShipment(input)]);
    expect(first.id).toBe(retry.id);
    expect(first).toMatchObject({ status: "PENDING", shippedAt: null, deliveredAt: null, trackingNumber: "LATE-1" });
    expect(await db.shipmentEvent.findMany({ where: { shipmentId: first.id }, select: { status: true } })).toEqual([{ status: "PENDING" }]);
    expect(await db.orderItem.findFirstOrThrow({ where: { orderId: advancedOrderId, sellerId } })).toMatchObject({ status });
    expect(await db.shipment.count({ where: { orderId: advancedOrderId, sellerId } })).toBe(1);
    await expect(advanceSellerShipment({ id: first.id, sellerId, actorId: ownerId, expectedStatus: "PENDING" })).rejects.toThrow(/event time/i);
    await expect(advanceSellerShipment({ id: first.id, sellerId, actorId: ownerId, expectedStatus: "PENDING", occurredAt: new Date(Date.now() + 60_000).toISOString() })).rejects.toThrow(/event time/i);
    await expect(advanceSellerShipment({ id: first.id, sellerId, actorId: ownerId, expectedStatus: "PENDING", occurredAt: "2025-02-30T00:00:00.000Z" })).rejects.toThrow(/event time/i);
    await expect(advanceSellerShipment({ id: first.id, sellerId, actorId: ownerId, expectedStatus: "PENDING", occurredAt: new Date(0).toISOString() })).rejects.toThrow(/event time/i);
    const createdAt = (await db.order.findUniqueOrThrow({ where: { id: advancedOrderId } })).createdAt;
    const pickupTime = new Date(Math.floor(createdAt.getTime() / 1000) * 1000).toISOString();
    await advanceSellerShipment({ id: first.id, sellerId, actorId: ownerId, expectedStatus: "PENDING", occurredAt: pickupTime });
    expect((await db.shipment.findUniqueOrThrow({ where: { id: first.id } })).shippedAt?.toISOString()).toBe(pickupTime);
    const audit = await db.auditLog.findFirstOrThrow({ where: { entityId: first.id, action: "STATUS_CHANGE" } });
    expect(audit.after).toMatchObject({ status: "PICKED_UP", occurredAt: pickupTime });
    if (status === "DELIVERED") {
      await advanceSellerShipment({ id: first.id, sellerId, actorId: ownerId, expectedStatus: "PICKED_UP" });
      await advanceSellerShipment({ id: first.id, sellerId, actorId: ownerId, expectedStatus: "IN_TRANSIT" });
      const delivery = { id: first.id, sellerId, actorId: ownerId, expectedStatus: "OUT_FOR_DELIVERY" };
      await expect(advanceSellerShipment({ ...delivery, occurredAt: new Date(new Date(pickupTime).getTime() - 1).toISOString() })).rejects.toThrow(/event time/i);
      await db.shipment.update({ where: { id: first.id }, data: { shippedAt: null } });
      await expect(advanceSellerShipment({ ...delivery, occurredAt: new Date().toISOString() })).rejects.toThrow(/event time/i);
      await db.shipment.update({ where: { id: first.id }, data: { shippedAt: new Date(pickupTime) } });
      const deliveryTime = new Date().toISOString();
      await advanceSellerShipment({ ...delivery, occurredAt: deliveryTime });
      expect((await db.shipment.findUniqueOrThrow({ where: { id: first.id } })).deliveredAt?.toISOString()).toBe(deliveryTime);
    }
  });
  it("rejects foreign orders, other sellers, and unreleased orders", async () => {
    await expect(createSellerShipment({ orderId, sellerId: otherSellerId, actorId: otherOwnerId })).rejects.toThrow(/order not found/i);
    await expect(createSellerShipment({ orderId, sellerId, actorId: otherOwnerId })).rejects.toThrow(/seller permission/i);
    await expect(createSellerShipment({ orderId: blockedOrderId, sellerId, actorId: ownerId })).rejects.toThrow(/not eligible/i);
    expect(await db.shipment.count({ where: { orderId: { in: [orderId, blockedOrderId] } } })).toBe(0);
  });
  it("serializes duplicate submissions, records one event, and does not ship the order", async () => {
    const input = { orderId, sellerId, actorId: ownerId, carrier: "Carrier", trackingNumber: "123" };
    const [first, second] = await Promise.all([createSellerShipment(input), createSellerShipment(input)]);
    expect(first.id).toBe(second.id);
    expect(await db.shipment.count({ where: { orderId, sellerId } })).toBe(1);
    expect(await db.shipmentEvent.count({ where: { shipmentId: first.id } })).toBe(1);
    expect(await db.orderItem.findFirstOrThrow({ where: { orderId, sellerId } })).toMatchObject({ status: "CONFIRMED" });
    await expect(createSellerShipment({ ...input, trackingNumber: "different" })).rejects.toThrow(/already exists/i);
    expect(await db.shipment.count({ where: { orderId, sellerId } })).toBe(1);
  });
  it("permits only authorized pending shipment edits and rejects stale updates", async () => {
    const shipment = await db.shipment.findFirstOrThrow({ where: { orderId, sellerId } });
    const input = { id: shipment.id, sellerId, actorId: ownerId, carrier: "New carrier", trackingNumber: "456", expectedCarrier: "Carrier", expectedTrackingNumber: "123", expectedUpdatedAt: shipment.updatedAt.toISOString() };
    await expect(updateSellerShipmentDetails({ ...input, actorId: otherOwnerId })).rejects.toThrow(/seller permission/i);
    await expect(updateSellerShipmentDetails({ ...input, sellerId: otherSellerId, actorId: otherOwnerId })).rejects.toThrow(/shipment not found/i);
    await db.orderItem.updateMany({ where: { orderId, sellerId }, data: { status: "CANCELLED" } });
    await expect(updateSellerShipmentDetails(input)).rejects.toThrow(/active order/i);
    await db.orderItem.updateMany({ where: { orderId, sellerId }, data: { status: "CONFIRMED" } });
    await updateSellerShipmentDetails(input);
    const updated = await db.shipment.findUniqueOrThrow({ where: { id: shipment.id } });
    expect(updated).toMatchObject({ carrier: "New carrier", trackingNumber: "456", status: "PENDING" });
    await expect(updateSellerShipmentDetails(input)).rejects.toThrow(/changed/i);
    await updateSellerShipmentDetails({ ...input, carrier: "Carrier", trackingNumber: "123", expectedCarrier: "New carrier", expectedTrackingNumber: "456", expectedUpdatedAt: updated.updatedAt.toISOString() });
    await expect(updateSellerShipmentDetails(input)).rejects.toThrow(/changed/i);
    expect(await db.auditLog.count({ where: { entityType: "Shipment", entityId: shipment.id, action: "UPDATE" } })).toBe(2);
  });
  it("fences shipment advancement, rejects stale replays and records one transition", async () => {
    const shipment = await db.shipment.findFirstOrThrow({ where: { orderId, sellerId } });
    const input = { id: shipment.id, sellerId, actorId: ownerId, expectedStatus: "PENDING", occurredAt: new Date().toISOString() };
    await expect(advanceSellerShipment({ ...input, actorId: otherOwnerId })).rejects.toThrow(/seller permission/i);
    await expect(advanceSellerShipment({ ...input, sellerId: otherSellerId, actorId: otherOwnerId })).rejects.toThrow(/shipment not found/i);
    await expect(advanceSellerShipment(input)).rejects.toThrow(/advance order fulfillment/i);
    expect(await db.shipmentEvent.count({ where: { shipmentId: shipment.id } })).toBe(1);
    await db.orderItem.updateMany({ where: { orderId, sellerId }, data: { status: "SHIPPED" } });
    const results = await Promise.allSettled([advanceSellerShipment(input), advanceSellerShipment(input)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((r) => r.status === "rejected")).toHaveLength(1);
    await expect(advanceSellerShipment(input)).rejects.toThrow(/changed/i);
    expect(await db.shipment.findUniqueOrThrow({ where: { id: shipment.id } })).toMatchObject({ status: "PICKED_UP" });
    expect(await db.shipmentEvent.count({ where: { shipmentId: shipment.id, status: "PICKED_UP" } })).toBe(1);
    expect(await db.auditLog.count({ where: { entityType: "Shipment", entityId: shipment.id, action: "STATUS_CHANGE" } })).toBe(1);
    await expect(updateSellerShipmentDetails({ id: shipment.id, sellerId, actorId: ownerId, carrier: "Changed", trackingNumber: "789", expectedCarrier: "Carrier", expectedTrackingNumber: "123", expectedUpdatedAt: shipment.updatedAt.toISOString() })).rejects.toThrow(/before pickup/i);
    expect(await db.auditLog.count({ where: { entityType: "Shipment", entityId: shipment.id, action: "UPDATE" } })).toBe(2);
  });
});
