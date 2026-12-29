import { afterAll, beforeAll, expect, it } from "vitest";
import { db } from "../index";
import { advanceSellerShipment, createSellerShipment, updateSellerShipmentDetails } from "../services/seller-shipments";
import { integrationDbEnabled, integrationSuite } from "../testing/integration-db";

const run = integrationSuite();
const stamp = `${Date.now()}-${Math.floor(Math.random() * 100000)}`;
let ownerId = "", otherOwnerId = "", buyerId = "", sellerId = "", otherSellerId = "";
let categoryId = "", productId = "", orderId = "", blockedOrderId = "", warehouseId = "", locationId = "", stockId = "";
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
  warehouseId = (await db.warehouse.create({ data: { sellerId, nameEn: stamp, type: "SELLER", country: "AE", city: "Dubai" } })).id;
  locationId = (await db.inventoryLocation.create({ data: { warehouseId, code: "MAIN" } })).id;
  stockId = (await db.inventoryStock.create({ data: { productId, locationId, qty: 2, reservedQty: 1 } })).id;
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
  await db.inventoryMovement.deleteMany({ where: { stockId } });
  await db.inventoryStock.deleteMany({ where: { id: stockId } });
  await db.inventoryLocation.deleteMany({ where: { id: locationId } });
  await db.warehouse.deleteMany({ where: { id: warehouseId } });
  await db.product.deleteMany({ where: { id: productId } });
  await db.category.deleteMany({ where: { id: categoryId } });
  await db.sellerProfile.deleteMany({ where: { id: { in: [sellerId, otherSellerId] } } });
  await db.user.deleteMany({ where: { id: { in: [ownerId, otherOwnerId, buyerId] } } });
});

run("seller shipment creation", () => {
  it.each(["SHIPPED", "OUT_FOR_DELIVERY", "DELIVERED"] as const)("refuses to create a misleading pending shipment for already %s lines", async (status) => {
    const advancedOrderId = advancedOrderIds[status]!;
    await expect(createSellerShipment({ orderId: advancedOrderId, sellerId, actorId: ownerId })).rejects.toThrow(/not eligible/i);
    expect(await db.shipment.count({ where: { orderId: advancedOrderId, sellerId } })).toBe(0);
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
    await expect(advanceSellerShipment({ ...input, occurredAt: undefined })).rejects.toThrow(/event time/i);
    await expect(advanceSellerShipment({ ...input, occurredAt: new Date(Date.now() + 60_000).toISOString() })).rejects.toThrow(/event time/i);
    await expect(advanceSellerShipment({ ...input, occurredAt: "2025-02-30T00:00:00.000Z" })).rejects.toThrow(/event time/i);
    await expect(advanceSellerShipment({ ...input, occurredAt: new Date(0).toISOString() })).rejects.toThrow(/event time/i);
    expect(await db.shipmentEvent.count({ where: { shipmentId: shipment.id } })).toBe(1);
    const results = await Promise.allSettled([advanceSellerShipment(input), advanceSellerShipment(input)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((r) => r.status === "rejected")).toHaveLength(1);
    await expect(advanceSellerShipment(input)).rejects.toThrow(/changed/i);
    expect(await db.shipment.findUniqueOrThrow({ where: { id: shipment.id } })).toMatchObject({ status: "PICKED_UP" });
    expect(await db.shipmentEvent.count({ where: { shipmentId: shipment.id, status: "PICKED_UP" } })).toBe(1);
    expect(await db.auditLog.count({ where: { entityType: "Shipment", entityId: shipment.id, action: "STATUS_CHANGE" } })).toBe(1);
    const pickupTime = input.occurredAt;
    expect((await db.shipment.findUniqueOrThrow({ where: { id: shipment.id } })).shippedAt?.toISOString()).toBe(pickupTime);
    await advanceSellerShipment({ id: shipment.id, sellerId, actorId: ownerId, expectedStatus: "PICKED_UP" });
    await advanceSellerShipment({ id: shipment.id, sellerId, actorId: ownerId, expectedStatus: "IN_TRANSIT" });
    const delivery = { id: shipment.id, sellerId, actorId: ownerId, expectedStatus: "OUT_FOR_DELIVERY" };
    await expect(advanceSellerShipment({ ...delivery, occurredAt: new Date(new Date(pickupTime).getTime() - 1).toISOString() })).rejects.toThrow(/event time/i);
    await db.shipment.update({ where: { id: shipment.id }, data: { shippedAt: null } });
    const deliveryTime = new Date().toISOString();
    await advanceSellerShipment({ ...delivery, occurredAt: deliveryTime });
    const delivered = await db.shipment.findUniqueOrThrow({ where: { id: shipment.id } });
    expect(delivered.deliveredAt?.toISOString()).toBe(deliveryTime);
    expect(delivered.shippedAt).toBeNull();
    await expect(updateSellerShipmentDetails({ id: shipment.id, sellerId, actorId: ownerId, carrier: "Changed", trackingNumber: "789", expectedCarrier: "Carrier", expectedTrackingNumber: "123", expectedUpdatedAt: shipment.updatedAt.toISOString() })).rejects.toThrow(/before pickup/i);
    expect(await db.auditLog.count({ where: { entityType: "Shipment", entityId: shipment.id, action: "UPDATE" } })).toBe(2);
  });
});

run("seller shipment details after dispatch", () => {
  async function lateShipment(status: "SHIPPED" | "DELIVERED") {
    const shipment = await createSellerShipment({ orderId: advancedOrderIds[status]!, sellerId, actorId: ownerId, carrier: "Carrier" });
    const read = () => db.shipment.findUniqueOrThrow({ where: { id: shipment.id } });
    const edit = async (carrier: string, trackingNumber: string) => {
      const now = await read();
      return updateSellerShipmentDetails({ id: now.id, sellerId, actorId: ownerId, carrier, trackingNumber,
        expectedCarrier: now.carrier, expectedTrackingNumber: now.trackingNumber, expectedUpdatedAt: now.updatedAt.toISOString() });
    };
    return { read, edit };
  }
  it("takes a missing tracking number while on the way, and never replaces what was recorded", async () => {
    const { read, edit } = await lateShipment("SHIPPED");
    expect(await read()).toMatchObject({ status: "PICKED_UP", trackingNumber: null });
    await expect(edit("Other carrier", "T-1")).rejects.toThrow(/before pickup/i);
    await edit("Carrier", "T-1");
    await expect(edit("Carrier", "T-2")).rejects.toThrow(/before pickup/i);
    await expect(edit("Carrier", "")).rejects.toThrow(/before pickup/i);
    expect(await read()).toMatchObject({ status: "PICKED_UP", carrier: "Carrier", trackingNumber: "T-1" });
  });
  it("still takes a tracking number when another of the seller's lines was returned", async () => {
    const product = await db.product.findUniqueOrThrow({ where: { id: productId } });
    const line = { productId, sellerId, sku: product.sku, nameEn: product.nameEn, nameAr: product.nameAr, quantity: 1, unitPrice: 100, vatAmount: 5, total: 105, status: "CONFIRMED" as const };
    const order = await db.order.create({ data: { orderNumber: `SH-RET-${stamp}`, userId: buyerId, type: "B2C", status: "CONFIRMED", currency: "AED", subtotal: 200, vatAmount: 10, total: 210, shippingAddress: {}, items: { create: [line, line] } } });
    advancedOrderIds.PARTLY_RETURNED = order.id;
    const shipment = await createSellerShipment({ orderId: order.id, sellerId, actorId: ownerId, carrier: "Carrier" });
    await db.order.update({ where: { id: order.id }, data: { status: "DELIVERED" } });
    await db.orderItem.updateMany({ where: { orderId: order.id }, data: { status: "DELIVERED" } });
    const returned = await db.orderItem.findFirstOrThrow({ where: { orderId: order.id } });
    await db.orderItem.update({ where: { id: returned.id }, data: { status: "RETURNED" } });

    await updateSellerShipmentDetails({ id: shipment.id, sellerId, actorId: ownerId, carrier: "Carrier", trackingNumber: "T-1",
      expectedCarrier: "Carrier", expectedTrackingNumber: null, expectedUpdatedAt: shipment.updatedAt.toISOString() });
    expect(await db.shipment.findUniqueOrThrow({ where: { id: shipment.id } })).toMatchObject({ trackingNumber: "T-1" });
  });
  it("adds nothing once delivered", async () => {
    const { read, edit } = await lateShipment("DELIVERED");
    await expect(edit("Carrier", "T-1")).rejects.toThrow(/before pickup/i);
    expect(await read()).toMatchObject({ status: "DELIVERED", trackingNumber: null });
  });
});
