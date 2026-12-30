/**
 * Fulfilment behaviour that spans services: late tracking for lines already marked
 * shipped, and returns on multi-seller orders. Orders, payment and fulfilment go
 * through the real services; only catalogue/seller rows are inserted directly.
 */
import { afterAll, beforeAll, expect } from "vitest";
import { it } from "vitest";
import { db } from "../index";
import { adminAdvanceOrder } from "../services/admin-operations";
import { createCustomerReturnRequests } from "../services/customer-returns";
import { finalizeInternalOrderPayment } from "../services/payments";
import { secureCreateOrder } from "../services/secure-checkout";
import { advanceSellerOrderItems } from "../services/seller-fulfillment";
import { advanceSellerShipment, createSellerShipment } from "../services/seller-shipments";
import { setReturnStatus } from "../services/workflow";
import { integrationDbEnabled, integrationSuite } from "../testing/integration-db";

const run = integrationSuite();
const base = `fulfilment-${Date.now()}-${Math.floor(Math.random() * 100000)}`;
let seq = 0;
const ids = {
  users: [] as string[], sellers: [] as string[], products: [] as string[], categories: [] as string[],
  warehouses: [] as string[], locations: [] as string[], stocks: [] as string[], orders: [] as string[],
};
let buyerId = "";

async function user(role: "CONSUMER" | "SELLER_OWNER" | "ADMIN") {
  const row = await db.user.create({ data: { email: `${base}-${seq++}@example.test`, firstName: "Fulfilment", lastName: role, role, status: "ACTIVE" } });
  ids.users.push(row.id);
  return row.id;
}

async function makeSeller() {
  const tag = `${base}-${seq++}`;
  const ownerId = await user("SELLER_OWNER");
  const seller = await db.sellerProfile.create({ data: {
    userId: ownerId, businessNameEn: tag, crNumber: tag, type: "DISTRIBUTOR", country: "SA", city: "Riyadh", status: "ACTIVE",
    bankDetails: { iban: "SA0380000000608010167519", bankName: "Test Bank", accountName: tag, updatedAt: "2026-01-01T00:00:00.000Z" },
  } });
  ids.sellers.push(seller.id);
  const category = await db.category.create({ data: { nameEn: tag, nameAr: tag, slug: tag } });
  ids.categories.push(category.id);
  const product = await db.product.create({ data: {
    sellerId: seller.id, categoryId: category.id, sku: tag, slug: tag, nameEn: tag, nameAr: tag, status: "ACTIVE",
    isPubliclyDiscoverable: true, isB2CEnabled: true, isB2BEnabled: true,
    prices: { create: { type: "B2C", currency: "SAR", minQty: 1, price: 100, vatRate: 15 } },
  } });
  ids.products.push(product.id);
  const warehouse = await db.warehouse.create({ data: { sellerId: seller.id, nameEn: tag, type: "SELLER", country: "SA", city: "Riyadh" } });
  ids.warehouses.push(warehouse.id);
  const location = await db.inventoryLocation.create({ data: { warehouseId: warehouse.id, code: "MAIN" } });
  ids.locations.push(location.id);
  const stock = await db.inventoryStock.create({ data: { productId: product.id, locationId: location.id, qty: 40, reservedQty: 0, reorderPoint: 0 } });
  ids.stocks.push(stock.id);
  return { id: seller.id, ownerId, productId: product.id, stockId: stock.id };
}
type Seller = Awaited<ReturnType<typeof makeSeller>>;

async function paidOrder(lines: Array<{ seller: Seller; quantity: number }>) {
  const order = await secureCreateOrder({
    userId: buyerId, type: "B2C", currency: "SAR",
    items: lines.map((line) => ({ productId: line.seller.productId, quantity: line.quantity })),
    shippingAddress: { label: "Office", line1: "Street 1", city: "Riyadh", country: "SA" },
    paymentMethod: "MOCK", idempotencyKey: `${base}-order-${seq++}`,
  } as Parameters<typeof secureCreateOrder>[0]);
  ids.orders.push(order.id);
  await finalizeInternalOrderPayment({ orderId: order.id, method: "MOCK", pilotMockAllowed: true, actorId: buyerId });
  return order.id;
}

async function advance(orderId: string, seller: Seller, to: "SHIPPED" | "DELIVERED") {
  const path = ["PROCESSING", "SHIPPED", "OUT_FOR_DELIVERY", "DELIVERED"] as const;
  for (const status of path.slice(0, path.indexOf(to) + 1)) {
    await advanceSellerOrderItems({ orderId, sellerId: seller.id, status, actorId: seller.ownerId });
  }
}

beforeAll(async () => {
  if (!integrationDbEnabled()) return;
  buyerId = await user("CONSUMER");
});

afterAll(async () => {
  if (!integrationDbEnabled()) return;
  const orderId = { in: ids.orders };
  const items = await db.orderItem.findMany({ where: { orderId }, select: { id: true } });
  await db.sellerPayout.deleteMany({ where: { sellerId: { in: ids.sellers } } });
  await db.sellerFinancialAdjustment.deleteMany({ where: { orderId } });
  await db.refund.deleteMany({ where: { orderId } });
  await db.returnRequest.deleteMany({ where: { orderId } });
  await db.shipment.deleteMany({ where: { orderId } });
  await db.orderLinePriceTrace.deleteMany({ where: { orderItemId: { in: items.map((item) => item.id) } } });
  await db.commission.deleteMany({ where: { orderId } });
  await db.auditLog.deleteMany({ where: { actorId: { in: ids.users } } });
  await db.order.deleteMany({ where: { id: orderId } });
  await db.commercialPriceSnapshot.deleteMany({ where: { productId: { in: ids.products } } });
  await db.inventoryMovement.deleteMany({ where: { stockId: { in: ids.stocks } } });
  await db.inventoryStock.deleteMany({ where: { id: { in: ids.stocks } } });
  await db.inventoryLocation.deleteMany({ where: { id: { in: ids.locations } } });
  await db.warehouse.deleteMany({ where: { id: { in: ids.warehouses } } });
  await db.product.deleteMany({ where: { id: { in: ids.products } } });
  await db.category.deleteMany({ where: { id: { in: ids.categories } } });
  await db.sellerProfile.deleteMany({ where: { id: { in: ids.sellers } } });
  await db.user.deleteMany({ where: { id: { in: ids.users } } });
});

const mark = (orderId: string, seller: Seller, status: "PROCESSING" | "SHIPPED" | "OUT_FOR_DELIVERY" | "DELIVERED") =>
  advanceSellerOrderItems({ orderId, sellerId: seller.id, status, actorId: seller.ownerId });
const record = (orderId: string, seller: Seller, facts: { carrier?: string; trackingNumber?: string }) =>
  createSellerShipment({ orderId, sellerId: seller.id, actorId: seller.ownerId, ...facts });

run("tracking for lines already marked shipped", () => {
  it("records tracking for a line marked shipped from the bulk action", async () => {
    const seller = await makeSeller();
    const order = await paidOrder([{ seller, quantity: 1 }]);
    // The bulk action calls exactly this service.
    await mark(order, seller, "SHIPPED");
    const tracking = await record(order, seller, { carrier: "Aramex", trackingNumber: "123456" })
      .then(() => "recorded", (error: Error) => `rejected: ${error.message}`);
    expect(tracking).toBe("recorded");
  });

  it("starts the late shipment at the stage the lines already reached and invents no times", async () => {
    for (const [reached, expected] of [["SHIPPED", "PICKED_UP"], ["OUT_FOR_DELIVERY", "OUT_FOR_DELIVERY"], ["DELIVERED", "DELIVERED"]] as const) {
      const seller = await makeSeller();
      const order = await paidOrder([{ seller, quantity: 1 }]);
      const path = ["SHIPPED", "OUT_FOR_DELIVERY", "DELIVERED"] as const;
      for (const status of path.slice(0, path.indexOf(reached) + 1)) await mark(order, seller, status);
      const shipment = await record(order, seller, { trackingNumber: "LATE-1" });
      expect(shipment).toMatchObject({ status: expected, shippedAt: null, deliveredAt: null, trackingNumber: "LATE-1" });
      expect(await db.shipmentEvent.findMany({ where: { shipmentId: shipment.id }, select: { status: true } })).toEqual([{ status: expected }]);
    }
  });

  it("refuses a late record that carries neither a carrier nor a tracking number", async () => {
    const seller = await makeSeller();
    const order = await paidOrder([{ seller, quantity: 1 }]);
    await mark(order, seller, "SHIPPED");
    await expect(record(order, seller, {})).rejects.toThrow(/carrier or tracking number/);
    expect(await db.shipment.count({ where: { orderId: order } })).toBe(0);
  });

  it("lets the seller keep advancing a late shipment", async () => {
    const seller = await makeSeller();
    const order = await paidOrder([{ seller, quantity: 1 }]);
    await mark(order, seller, "SHIPPED");
    const shipment = await record(order, seller, { carrier: "Aramex" });
    await advanceSellerShipment({ id: shipment.id, sellerId: seller.id, actorId: seller.ownerId, expectedStatus: "PICKED_UP" });
    expect((await db.shipment.findUniqueOrThrow({ where: { id: shipment.id } })).status).toBe("IN_TRANSIT");
  });
});

run("returns on a multi-seller order", () => {
  it("lets the buyer return a delivered line while another seller has not delivered", async () => {
    const sellerA = await makeSeller();
    const sellerB = await makeSeller();
    const order = await paidOrder([{ seller: sellerA, quantity: 1 }, { seller: sellerB, quantity: 1 }]);
    await advance(order, sellerA, "DELIVERED");
    const line = await db.orderItem.findFirstOrThrow({ where: { orderId: order, sellerId: sellerA.id } });
    const orderStatus = (await db.order.findUniqueOrThrow({ where: { id: order } })).status;
    expect(line.status, "setup: seller A line delivered").toBe("DELIVERED");
    expect(orderStatus, "setup: the order as a whole is not delivered").not.toBe("DELIVERED");
    const observed = await createCustomerReturnRequests({ userId: buyerId, orderId: order, reason: "Damaged", selections: [{ orderItemId: line.id, quantity: 1 }] })
      .then((rows) => `created ${rows.length}`, (error: Error) => `rejected: ${error.message}`);
    expect(observed).toBe("created 1");
  });

  /** Seller A delivered, buyer returned A's line, platform refunded it; seller B has not shipped. */
  async function returnedBeforeOtherSellerShips() {
    const sellerA = await makeSeller();
    const sellerB = await makeSeller();
    const order = await paidOrder([{ seller: sellerA, quantity: 1 }, { seller: sellerB, quantity: 1 }]);
    await advance(order, sellerA, "DELIVERED");
    const line = await db.orderItem.findFirstOrThrow({ where: { orderId: order, sellerId: sellerA.id } });
    const [request] = await createCustomerReturnRequests({ userId: buyerId, orderId: order, reason: "Damaged", selections: [{ orderItemId: line.id, quantity: 1 }] });
    const adminId = await user("ADMIN");
    for (const status of ["APPROVED", "RECEIVED", "REFUNDED"] as const) {
      await setReturnStatus({ returnId: request!.id, status, actorId: adminId, ...(status === "REFUNDED" ? { refundReference: `REF-${request!.id}` } : {}) });
    }
    // A wholly refunded line is recorded as returned.
    await db.orderItem.update({ where: { id: line.id }, data: { status: "RETURNED" } });
    return { order, sellerA, sellerB, adminId, returnedLineId: line.id };
  }
  const outcome = async (orderId: string, returnedLineId: string) => ({
    order: (await db.order.findUniqueOrThrow({ where: { id: orderId } })).status,
    returned: (await db.orderItem.findUniqueOrThrow({ where: { id: returnedLineId } })).status,
  });

  it("can refund that line without stopping the other seller from delivering", async () => {
    const { order, sellerB, returnedLineId } = await returnedBeforeOtherSellerShips();
    await advance(order, sellerB, "DELIVERED");
    expect(await outcome(order, returnedLineId)).toEqual({ order: "DELIVERED", returned: "RETURNED" });
    expect(await db.refund.count({ where: { orderId: order } })).toBe(1);
  });

  it("lets operations advance the rest of the order past a returned line", async () => {
    const { order, sellerA, adminId, returnedLineId } = await returnedBeforeOtherSellerShips();
    const shipped = () => db.inventoryMovement.count({ where: { stockId: sellerA.stockId, type: "OUT" } });
    const before = await shipped();
    await adminAdvanceOrder({ orderId: order, to: "DELIVERED", actorId: adminId });
    expect(await outcome(order, returnedLineId)).toEqual({ order: "DELIVERED", returned: "RETURNED" });
    // The returned units were consumed once, when seller A first shipped them.
    expect(await shipped()).toBe(before);
  });

  it("still refuses a line that has not been delivered", async () => {
    const sellerA = await makeSeller();
    const sellerB = await makeSeller();
    const order = await paidOrder([{ seller: sellerA, quantity: 1 }, { seller: sellerB, quantity: 1 }]);
    await advance(order, sellerA, "DELIVERED");
    const lines = await db.orderItem.findMany({ where: { orderId: order } });
    await expect(createCustomerReturnRequests({ userId: buyerId, orderId: order, reason: "Damaged", selections: lines.map((line) => ({ orderItemId: line.id, quantity: 1 })) }))
      .rejects.toThrow("RETURN_ORDER_NOT_DELIVERED");
    expect(await db.returnRequest.count({ where: { orderId: order } })).toBe(0);
  });

  it("refuses returns on a cancelled order even for a delivered line", async () => {
    const seller = await makeSeller();
    const order = await paidOrder([{ seller, quantity: 1 }]);
    await advance(order, seller, "DELIVERED");
    await db.order.update({ where: { id: order }, data: { status: "CANCELLED" } });
    const line = await db.orderItem.findFirstOrThrow({ where: { orderId: order } });
    await expect(createCustomerReturnRequests({ userId: buyerId, orderId: order, reason: "Damaged", selections: [{ orderItemId: line.id, quantity: 1 }] }))
      .rejects.toThrow("RETURN_ORDER_NOT_DELIVERED");
  });
});
