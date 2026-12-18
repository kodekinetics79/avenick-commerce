import { afterAll, beforeAll, expect, it } from "vitest";
import { db } from "../index";
import { integrationDbEnabled, integrationSuite } from "../testing/integration-db";
import { createSellerShipment, advanceSellerShipment } from "../services/seller-shipments";
import { advanceSellerOrderItems } from "../services/seller-fulfillment";
import { adminAdvanceOrder, adminCancelOrder } from "../services/admin-operations";
import { createCustomerReturnRequests } from "../services/customer-returns";
import { setReturnStatus } from "../services/workflow";

const run = integrationSuite();
const stamp = `coherence-${Date.now()}-${Math.floor(Math.random() * 100000)}`;
const ids = { users: [] as string[], sellers: [] as string[], products: [] as string[], stocks: [] as string[], locations: [] as string[], warehouses: [] as string[] };
let categoryId = "", orderId = "", adminId = "", buyerId = "";
const extraOrders: string[] = [];

beforeAll(async () => {
  if (!integrationDbEnabled()) return;
  const admin = await db.user.create({ data: { email: `${stamp}-admin@test.invalid`, firstName: "Admin", lastName: "Test", role: "ADMIN", status: "ACTIVE" } });
  const buyer = await db.user.create({ data: { email: `${stamp}-buyer@test.invalid`, firstName: "Buyer", lastName: "Test", role: "CONSUMER", status: "ACTIVE" } });
  adminId = admin.id; buyerId = buyer.id; ids.users.push(admin.id, buyer.id);
  categoryId = (await db.category.create({ data: { nameEn: stamp, nameAr: stamp, slug: stamp } })).id;
  for (let i = 0; i < 2; i++) {
    const owner = await db.user.create({ data: { email: `${stamp}-${i}@test.invalid`, firstName: "Owner", lastName: "Test", role: "SELLER_OWNER", status: "ACTIVE" } });
    ids.users.push(owner.id);
    const seller = await db.sellerProfile.create({ data: { userId: owner.id, businessNameEn: stamp, crNumber: `${stamp}-${i}`, type: "DISTRIBUTOR", country: "AE", city: "Dubai", status: "ACTIVE" } });
    ids.sellers.push(seller.id);
    const product = await db.product.create({ data: { sellerId: seller.id, categoryId, sku: `${stamp}-${i}`, slug: `${stamp}-${i}`, nameEn: stamp, nameAr: stamp, status: "ACTIVE" } });
    ids.products.push(product.id);
    const warehouse = await db.warehouse.create({ data: { sellerId: seller.id, nameEn: stamp, type: "SELLER", country: "AE", city: "Dubai" } });
    ids.warehouses.push(warehouse.id);
    const location = await db.inventoryLocation.create({ data: { warehouseId: warehouse.id, code: "MAIN" } });
    ids.locations.push(location.id);
    const stock = await db.inventoryStock.create({ data: { productId: product.id, locationId: location.id, qty: 5, reservedQty: 1 } });
    ids.stocks.push(stock.id);
  }
  const order = await db.order.create({ data: { orderNumber: stamp, userId: buyerId, type: "B2C", status: "CONFIRMED", currency: "AED", subtotal: 2, vatAmount: 0, total: 2, shippingAddress: {}, items: { create: ids.products.map((productId, i) => ({ productId, sellerId: ids.sellers[i]!, sku: `${stamp}-${i}`, nameEn: stamp, nameAr: stamp, quantity: 1, unitPrice: 1, vatAmount: 0, total: 1, status: "CONFIRMED" })) } } });
  orderId = order.id;
});

afterAll(async () => {
  if (!integrationDbEnabled()) return;
  await db.auditLog.deleteMany({ where: { actorId: { in: ids.users } } });
  await db.order.deleteMany({ where: { id: { in: [orderId, ...extraOrders] } } });
  await db.inventoryMovement.deleteMany({ where: { stockId: { in: ids.stocks } } });
  await db.inventoryStock.deleteMany({ where: { id: { in: ids.stocks } } });
  await db.inventoryLocation.deleteMany({ where: { id: { in: ids.locations } } });
  await db.warehouse.deleteMany({ where: { id: { in: ids.warehouses } } });
  await db.product.deleteMany({ where: { id: { in: ids.products } } });
  await db.category.deleteMany({ where: { id: categoryId } });
  await db.sellerProfile.deleteMany({ where: { id: { in: ids.sellers } } });
  await db.user.deleteMany({ where: { id: { in: ids.users } } });
});

run("shipment and fulfillment coherence", () => {
  it("prevents seller or admin bypass and consumes only the seller's stock atomically on pickup", async () => {
    const sellerId = ids.sellers[0]!; const actorId = ids.users[2]!;
    const shipment = await createSellerShipment({ orderId, sellerId, actorId });
    await expect(advanceSellerOrderItems({ orderId, sellerId, actorId, status: "SHIPPED" })).rejects.toThrow(/shipment/i);
    await expect(adminAdvanceOrder({ orderId, actorId: adminId, to: "SHIPPED" })).rejects.toThrow(/shipment/i);
    expect(await db.inventoryStock.findUniqueOrThrow({ where: { id: ids.stocks[0] } })).toMatchObject({ qty: 5, reservedQty: 1 });
    const pickup = { id: shipment.id, sellerId, actorId, expectedStatus: "PENDING", occurredAt: new Date().toISOString() };
    const outcomes = await Promise.allSettled([advanceSellerShipment(pickup), advanceSellerShipment(pickup)]);
    expect(outcomes.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect((await db.shipment.findUniqueOrThrow({ where: { id: shipment.id } })).status).toBe("PICKED_UP");
    expect((await db.orderItem.findFirstOrThrow({ where: { orderId, sellerId } })).status).toBe("SHIPPED");
    expect((await db.orderItem.findFirstOrThrow({ where: { orderId, sellerId: ids.sellers[1] } })).status).toBe("CONFIRMED");
    expect(await db.inventoryStock.findUniqueOrThrow({ where: { id: ids.stocks[0] } })).toMatchObject({ qty: 4, reservedQty: 0 });
    expect(await db.inventoryStock.findUniqueOrThrow({ where: { id: ids.stocks[1] } })).toMatchObject({ qty: 5, reservedQty: 1 });
    expect(await db.inventoryMovement.count({ where: { stockId: ids.stocks[0], type: "OUT" } })).toBe(1);
    await expect(adminAdvanceOrder({ orderId, actorId: adminId, to: "DELIVERED" })).rejects.toThrow(/shipment/i);
    await advanceSellerShipment({ id: shipment.id, sellerId, actorId, expectedStatus: "PICKED_UP" });
    await advanceSellerShipment({ id: shipment.id, sellerId, actorId, expectedStatus: "IN_TRANSIT" });
    expect((await db.orderItem.findFirstOrThrow({ where: { orderId, sellerId } })).status).toBe("OUT_FOR_DELIVERY");
    await advanceSellerShipment({ id: shipment.id, sellerId, actorId, expectedStatus: "OUT_FOR_DELIVERY", occurredAt: new Date().toISOString() });
    expect((await db.orderItem.findFirstOrThrow({ where: { orderId, sellerId } })).status).toBe("DELIVERED");
    expect((await db.orderItem.findFirstOrThrow({ where: { orderId, sellerId: ids.sellers[1] } })).status).toBe("CONFIRMED");
    expect((await db.order.findUniqueOrThrow({ where: { id: orderId } })).status).toBe("CONFIRMED");
    expect(await db.inventoryMovement.count({ where: { stockId: ids.stocks[0], type: "OUT" } })).toBe(1);
  });
  it("rejects a late shipment whose carrier facts are unknown and preserves legacy fulfillment without a shipment", async () => {
    const sellerId = ids.sellers[1]!; const actorId = ids.users[3]!;
    await advanceSellerOrderItems({ orderId, sellerId, actorId, status: "SHIPPED" });
    await expect(createSellerShipment({ orderId, sellerId, actorId })).rejects.toThrow(/eligible/i);
    expect(await db.shipment.count({ where: { orderId, sellerId } })).toBe(0);
    expect((await db.orderItem.findFirstOrThrow({ where: { orderId, sellerId } })).status).toBe("SHIPPED");
    await advanceSellerOrderItems({ orderId, sellerId, actorId, status: "DELIVERED" });
    const item = await db.orderItem.findFirstOrThrow({ where: { orderId, sellerId: ids.sellers[0] } });
    const [request] = await createCustomerReturnRequests({ userId: buyerId, orderId, reason: "Return", selections: [{ orderItemId: item.id, quantity: 1 }] });
    await setReturnStatus({ returnId: request!.id, status: "APPROVED", actorId: adminId });
    await setReturnStatus({ returnId: request!.id, status: "REFUNDED", actorId: adminId, refundReference: `refund-${stamp}` });
    const shipment = await db.shipment.findFirstOrThrow({ where: { orderId, sellerId: ids.sellers[0] } });
    expect(shipment.status).toBe("DELIVERED");
    expect((await db.refund.findFirstOrThrow({ where: { orderId } })).status).toBe("COMPLETED");
  });
  it("blocks shipment creation before release and after cancellation", async () => {
    await db.inventoryStock.update({ where: { id: ids.stocks[0] }, data: { qty: 5, reservedQty: 1 } });
    const sellerId = ids.sellers[0]!; const actorId = ids.users[2]!;
    const order = await db.order.create({ data: { orderNumber: `${stamp}-cancel`, userId: buyerId, type: "B2C", status: "PENDING_PAYMENT", currency: "AED", subtotal: 1, vatAmount: 0, total: 1, shippingAddress: {}, items: { create: { productId: ids.products[0]!, sellerId, sku: `${stamp}-0`, nameEn: stamp, nameAr: stamp, quantity: 1, unitPrice: 1, vatAmount: 0, total: 1, status: "PENDING_PAYMENT" } } } });
    extraOrders.push(order.id);
    await expect(createSellerShipment({ orderId: order.id, sellerId, actorId })).rejects.toThrow(/eligible/i);
    await adminCancelOrder({ orderId: order.id, actorId: adminId, reason: "Cancelled before payment" });
    await expect(createSellerShipment({ orderId: order.id, sellerId, actorId })).rejects.toThrow(/eligible/i);
    expect(await db.shipment.count({ where: { orderId: order.id } })).toBe(0);
    expect(await db.inventoryStock.findUniqueOrThrow({ where: { id: ids.stocks[0] } })).toMatchObject({ reservedQty: 0 });
  });
  it("serializes a competing admin advance and pickup without exposing an inconsistent shipment", async () => {
    await db.inventoryStock.updateMany({ where: { id: { in: ids.stocks } }, data: { qty: 5, reservedQty: 1 } });
    const order = await db.order.create({ data: { orderNumber: `${stamp}-race`, userId: buyerId, type: "B2C", status: "CONFIRMED", currency: "AED", subtotal: 2, vatAmount: 0, total: 2, shippingAddress: {}, items: { create: ids.products.map((productId, i) => ({ productId, sellerId: ids.sellers[i]!, sku: `${stamp}-${i}`, nameEn: stamp, nameAr: stamp, quantity: 1, unitPrice: 1, vatAmount: 0, total: 1, status: "CONFIRMED" })) } } });
    extraOrders.push(order.id);
    const sellerId = ids.sellers[0]!; const actorId = ids.users[2]!;
    const shipment = await createSellerShipment({ orderId: order.id, sellerId, actorId });
    const results = await Promise.allSettled([
      advanceSellerShipment({ id: shipment.id, sellerId, actorId, expectedStatus: "PENDING", occurredAt: new Date().toISOString() }),
      adminAdvanceOrder({ orderId: order.id, actorId: adminId, to: "SHIPPED" }),
    ]);
    expect(results[0]?.status).toBe("fulfilled");
    expect((await db.shipment.findUniqueOrThrow({ where: { id: shipment.id } })).status).toBe("PICKED_UP");
    expect((await db.orderItem.findFirstOrThrow({ where: { orderId: order.id, sellerId } })).status).toBe("SHIPPED");
    expect(await db.inventoryStock.findUniqueOrThrow({ where: { id: ids.stocks[0] } })).toMatchObject({ qty: 4, reservedQty: 0 });
    expect(await db.inventoryMovement.count({ where: { stockId: ids.stocks[0], reference: order.orderNumber, type: "OUT" } })).toBe(1);
    const otherLine = await db.orderItem.findFirstOrThrow({ where: { orderId: order.id, sellerId: ids.sellers[1] } });
    expect(["CONFIRMED", "SHIPPED"]).toContain(otherLine.status);
    expect((await db.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe(otherLine.status);
  });
  it("rolls back the shipment and event if inventory is incomplete or actor lacks fulfillment permission", async () => {
    const sellerId = ids.sellers[0]!; const actorId = ids.users[2]!;
    const order = await db.order.create({ data: { orderNumber: `${stamp}-rollback`, userId: buyerId, type: "B2C", status: "CONFIRMED", currency: "AED", subtotal: 1, vatAmount: 0, total: 1, shippingAddress: {}, items: { create: { productId: ids.products[0]!, sellerId, sku: `${stamp}-0`, nameEn: stamp, nameAr: stamp, quantity: 1, unitPrice: 1, vatAmount: 0, total: 1, status: "CONFIRMED" } } } });
    extraOrders.push(order.id);
    const staff = await db.user.create({ data: { email: `${stamp}-staff@test.invalid`, firstName: "Staff", lastName: "Test", role: "SELLER_STAFF", status: "ACTIVE" } });
    ids.users.push(staff.id);
    await db.sellerMembership.create({ data: { userId: staff.id, sellerId, title: "Shipment only", permissions: ["shipments.manage"], isActive: true } });
    const shipment = await createSellerShipment({ orderId: order.id, sellerId, actorId });
    const pickup = { id: shipment.id, sellerId, expectedStatus: "PENDING", occurredAt: new Date().toISOString() };
    await expect(advanceSellerShipment({ ...pickup, actorId: staff.id })).rejects.toThrow(/orders.fulfill/i);
    await expect(advanceSellerShipment({ ...pickup, actorId })).rejects.toThrow(/reserved inventory is incomplete/i);
    expect((await db.shipment.findUniqueOrThrow({ where: { id: shipment.id } })).status).toBe("PENDING");
    expect((await db.orderItem.findFirstOrThrow({ where: { orderId: order.id, sellerId } })).status).toBe("CONFIRMED");
    expect(await db.shipmentEvent.count({ where: { shipmentId: shipment.id, status: "PICKED_UP" } })).toBe(0);
  });
  it("records a provided delivery for a legacy in-transit shipment without inventing its unknown pickup time", async () => {
    const sellerId = ids.sellers[0]!; const actorId = ids.users[2]!;
    const order = await db.order.create({ data: { orderNumber: `${stamp}-legacy`, userId: buyerId, type: "B2C", status: "SHIPPED", currency: "AED", subtotal: 1, vatAmount: 0, total: 1, shippingAddress: {}, items: { create: { productId: ids.products[0]!, sellerId, sku: `${stamp}-0`, nameEn: stamp, nameAr: stamp, quantity: 1, unitPrice: 1, vatAmount: 0, total: 1, status: "SHIPPED" } } } });
    extraOrders.push(order.id);
    const shipment = await db.shipment.create({ data: { orderId: order.id, sellerId, shipmentNumber: `${stamp}-legacy-shipment`, status: "IN_TRANSIT" } });
    await advanceSellerShipment({ id: shipment.id, sellerId, actorId, expectedStatus: "IN_TRANSIT" });
    const deliveryTime = new Date().toISOString();
    await advanceSellerShipment({ id: shipment.id, sellerId, actorId, expectedStatus: "OUT_FOR_DELIVERY", occurredAt: deliveryTime });
    const delivered = await db.shipment.findUniqueOrThrow({ where: { id: shipment.id } });
    expect(delivered).toMatchObject({ status: "DELIVERED", shippedAt: null });
    expect(delivered.deliveredAt?.toISOString()).toBe(deliveryTime);
    expect((await db.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe("DELIVERED");
  });
});
