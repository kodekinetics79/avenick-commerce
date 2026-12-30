import { afterAll, beforeAll, expect, it } from "vitest";
import { Prisma, type OrderStatus } from "@prisma/client";
import { db } from "../index";
import { integrationDbEnabled, integrationSuite } from "../testing/integration-db";
import { getSellerOrderProjections } from "../services/seller-order-projections";
import { getOrdersForSeller } from "../services/orders";
import { advanceSellerOrderItems } from "../services/seller-fulfillment";
import { createCustomerReturnRequests } from "../services/customer-returns";
import { lockUserCommerceRows } from "../services/checkout-invariants";
import { createSellerShipment, advanceSellerShipment, updateSellerShipmentDetails } from "../services/seller-shipments";
import { setReturnStatus } from "../services/workflow";

const run = integrationSuite();
const stamp = `task4-${Date.now()}-${Math.floor(Math.random() * 100000)}`;
const ids = { users: [] as string[], sellers: [] as string[], products: [] as string[], orders: [] as string[] };
let buyerId = "", staffId = "", adminId = "", categoryId = "";
const owners: string[] = [];

beforeAll(async () => {
  if (!integrationDbEnabled()) return;
  for (const role of ["CONSUMER", "SELLER_STAFF", "SELLER_OWNER", "SELLER_OWNER"] as const) {
    const user = await db.user.create({ data: { email: `${stamp}-${ids.users.length}@test.invalid`, firstName: "Audit", lastName: "Test", role, status: "ACTIVE" } });
    ids.users.push(user.id);
  }
  [buyerId, staffId] = ids.users as [string, string];
  owners.push(...ids.users.slice(2));
  // Only the platform confirms a refund.
  adminId = (await db.user.create({ data: { email: `${stamp}-admin@test.invalid`, firstName: "Audit", lastName: "Admin", role: "ADMIN", status: "ACTIVE" } })).id;
  ids.users.push(adminId);
  categoryId = (await db.category.create({ data: { nameEn: stamp, nameAr: stamp, slug: stamp } })).id;
  for (const [i, userId] of owners.entries()) {
    const seller = await db.sellerProfile.create({ data: { userId, businessNameEn: `${stamp}-${i}`, crNumber: `${stamp}-${i}`, type: "DISTRIBUTOR", country: "AE", city: "Dubai", status: "ACTIVE" } });
    ids.sellers.push(seller.id);
    const product = await db.product.create({ data: { sellerId: seller.id, categoryId, sku: `${stamp}-${i}`, slug: `${stamp}-${i}`, nameEn: `Product ${i}`, nameAr: `Product ${i}`, status: "ACTIVE" } });
    ids.products.push(product.id);
  }
  await db.sellerMembership.create({ data: { userId: staffId, sellerId: ids.sellers[0]!, permissions: ["orders.view", "shipments.view", "returns.view"], isActive: true } });
});

async function order(status: OrderStatus = "CONFIRMED", sellerIndexes = [0, 1]) {
  const created = await db.order.create({ data: {
    orderNumber: `${stamp}-${ids.orders.length}`, userId: buyerId, type: "B2C", status,
    currency: "AED", subtotal: 300, vatAmount: 15, total: 315, shippingAddress: { line1: "Private address" },
    notes: "Private marketplace note", createdAt: new Date(Date.now() - 60_000),
    items: { create: sellerIndexes.map((i) => ({ productId: ids.products[i]!, sellerId: ids.sellers[i]!, sku: `${stamp}-${i}`, nameEn: `Product ${i}`, nameAr: `Product ${i}`, quantity: 1, unitPrice: (i + 1) * 100, vatAmount: (i + 1) * 5, total: (i + 1) * 105, status })) },
  }, include: { items: true } });
  ids.orders.push(created.id);
  return created;
}

function request(o: Awaited<ReturnType<typeof order>>) {
  return { userId: buyerId, orderId: o.id, reason: "Damaged item", selections: [{ orderItemId: o.items[0]!.id, quantity: 1 }] };
}

afterAll(async () => {
  if (!integrationDbEnabled()) return;
  await db.auditLog.deleteMany({ where: { actorId: { in: ids.users } } });
  await db.sellerFinancialAdjustment.deleteMany({ where: { orderId: { in: ids.orders } } });
  await db.order.deleteMany({ where: { id: { in: ids.orders } } });
  await db.product.deleteMany({ where: { id: { in: ids.products } } });
  if (categoryId) await db.category.deleteMany({ where: { id: categoryId } });
  await db.sellerProfile.deleteMany({ where: { id: { in: ids.sellers } } });
  await db.user.deleteMany({ where: { id: { in: ids.users } } });
});

run("Task 4 seller order and return boundaries", () => {
  it.each(["suspended", "deleted"])("rejects a %s personal buyer's stale return session without writes", async (state) => {
    const o = await order("DELIVERED");
    await db.user.update({ where: { id: buyerId }, data: state === "suspended" ? { status: "SUSPENDED" } : { deletedAt: new Date() } });
    try {
      await expect(createCustomerReturnRequests(request(o))).rejects.toThrow(/RETURN_.*AUTHORITY/);
      expect(await db.returnRequest.count({ where: { orderId: o.id } })).toBe(0);
      expect(await db.auditLog.count({ where: { actorId: buyerId, entityType: "ReturnRequest" } })).toBe(0);
    } finally {
      await db.user.update({ where: { id: buyerId }, data: { status: "ACTIVE", deletedAt: null } });
    }
  });

  it("waits for a competing personal-buyer suspension and then rejects the return", async () => {
    const o = await order("DELIVERED");
    let unlock!: () => void, locked!: () => void;
    const held = new Promise<void>((resolve) => { unlock = resolve; });
    const ready = new Promise<void>((resolve) => { locked = resolve; });
    const suspension = db.$transaction(async (tx) => {
      await lockUserCommerceRows(tx, [buyerId]);
      await tx.user.update({ where: { id: buyerId }, data: { status: "SUSPENDED" } });
      locked();
      await held;
    });
    await ready;
    const result = createCustomerReturnRequests(request(o)).then(() => "committed", (error: Error) => error.message);
    try {
      await expect.poll(async () => {
        const rows = await db.$queryRaw<Array<{ waiting: boolean }>>(Prisma.sql`
          SELECT EXISTS(SELECT 1 FROM pg_locks WHERE locktype = 'advisory' AND NOT granted
            AND objid = (hashtext(${`user-commerce:${buyerId}`})::bigint & 4294967295)::oid) AS waiting`);
        return rows[0]?.waiting;
      }, { timeout: 1500, interval: 20 }).toBe(true);
    } finally {
      unlock();
      await suspension;
      const outcome = await result;
      await db.user.update({ where: { id: buyerId }, data: { status: "ACTIVE" } });
      expect(outcome).toMatch(/RETURN_.*AUTHORITY/);
    }
    expect(await db.returnRequest.count({ where: { orderId: o.id } })).toBe(0);
  });

  it("omits another seller's actor and free-text history from seller projections", async () => {
    const o = await order();
    await db.orderStatusHistory.create({ data: { orderId: o.id, status: "CONFIRMED", actorId: owners[1]!, message: "Other seller confidential operational note" } });
    const result = await getSellerOrderProjections(ids.sellers[0]!, {});
    const projected = result.orders.find((row) => row.id === o.id)!;
    expect(projected.items.map((item) => item.sellerId)).toEqual([ids.sellers[0]]);
    expect(projected.total).toBe(105);
    expect(JSON.stringify(projected)).not.toContain("Other seller confidential operational note");
    expect(JSON.stringify(projected)).not.toContain(owners[1]);
  });

  it("keeps the legacy seller order reader scoped to seller amounts and safe fields", async () => {
    const o = await order();
    const result = await getOrdersForSeller(ids.sellers[0]!, {});
    const projected = result.orders.find((row) => row.id === o.id)!;
    expect(Number(projected.total)).toBe(105);
    expect(Number(projected.subtotal)).toBe(100);
    expect(Number(projected.vatAmount)).toBe(5);
    expect(projected.items).toHaveLength(1);
    expect(projected).not.toHaveProperty("notes");
    expect(projected).not.toHaveProperty("shippingAddress");
  });

  it("does not emit duplicate status-change audits for a retried fulfillment", async () => {
    const o = await order();
    const input = { orderId: o.id, sellerId: ids.sellers[0]!, actorId: owners[0]!, status: "PROCESSING" as const };
    await Promise.all([advanceSellerOrderItems(input), advanceSellerOrderItems(input)]);
    expect(await db.auditLog.count({ where: { entityType: "OrderSellerFulfillment", entityId: o.id } })).toBe(1);
    expect((await db.order.findUniqueOrThrow({ where: { id: o.id } })).status).toBe("CONFIRMED");
    expect((await db.orderItem.findFirstOrThrow({ where: { orderId: o.id, sellerId: ids.sellers[1] } })).status).toBe("CONFIRMED");
  });

  it("denies view-only staff every shipment, fulfillment, and return mutation", async () => {
    const o = await order();
    const sellerId = ids.sellers[0]!;
    const shipment = await createSellerShipment({ orderId: o.id, sellerId, actorId: owners[0]! });
    await expect(createSellerShipment({ orderId: o.id, sellerId, actorId: staffId })).rejects.toThrow(/permission/i);
    await expect(advanceSellerOrderItems({ orderId: o.id, sellerId, actorId: staffId, status: "PROCESSING" })).rejects.toThrow(/permission/i);
    await expect(advanceSellerShipment({ id: shipment.id, sellerId, actorId: staffId, expectedStatus: "PENDING", occurredAt: new Date().toISOString() })).rejects.toThrow(/permission/i);
    await expect(updateSellerShipmentDetails({ id: shipment.id, sellerId, actorId: staffId, carrier: "Carrier", trackingNumber: "123", expectedCarrier: null, expectedTrackingNumber: null, expectedUpdatedAt: shipment.updatedAt.toISOString() })).rejects.toThrow(/permission/i);
    const delivered = await order("DELIVERED");
    const [ret] = await createCustomerReturnRequests(request(delivered));
    await expect(setReturnStatus({ returnId: ret!.id, actorId: staffId, status: "APPROVED" })).rejects.toThrow(/authority/i);
    expect((await db.shipment.findUniqueOrThrow({ where: { id: shipment.id } })).status).toBe("PENDING");
    expect((await db.returnRequest.findUniqueOrThrow({ where: { id: ret!.id } })).status).toBe("REQUESTED");
    expect(await db.auditLog.count({ where: { actorId: staffId } })).toBe(0);
  });

  it("isolates return ownership and selected value, rejects illegal transitions and duplicate refunds", async () => {
    const o = await order("DELIVERED");
    await expect(createCustomerReturnRequests({ ...request(o), userId: owners[1]! })).rejects.toThrow("RETURN_ORDER_NOT_FOUND");
    const [ret] = await createCustomerReturnRequests(request(o));
    const returnId = ret!.id;
    expect(ret).toMatchObject({ sellerId: ids.sellers[0], status: "REQUESTED" });
    expect(Number(ret!.refundAmount)).toBe(105);
    await expect(setReturnStatus({ returnId, actorId: owners[1]!, status: "APPROVED" })).rejects.toThrow(/authority/i);
    await expect(setReturnStatus({ returnId, actorId: adminId, status: "REFUNDED", refundReference: "REF" })).rejects.toThrow(/cannot move/i);
    await setReturnStatus({ returnId, actorId: owners[0]!, status: "APPROVED" });
    await expect(setReturnStatus({ returnId, actorId: adminId, status: "REFUNDED" })).rejects.toThrow(/reference/i);
    await expect(setReturnStatus({ returnId, actorId: adminId, status: "REFUNDED", refundReference: "REF", refundAmount: 106 })).rejects.toThrow(/exceed/i);
    await setReturnStatus({ returnId, actorId: adminId, status: "REFUNDED", refundReference: "REF" });
    await expect(setReturnStatus({ returnId, actorId: adminId, status: "REFUNDED", refundReference: "REF" })).rejects.toThrow(/cannot move/i);
    expect(await db.refund.count({ where: { returnRequestId: returnId } })).toBe(1);
    expect(await db.returnRequest.count({ where: { orderId: o.id, sellerId: ids.sellers[1] } })).toBe(0);
  });

  it.each(["CANCELLED", "REFUNDED", "RETURNED", "PENDING_PAYMENT"] as const)("blocks fulfillment and shipment writes on %s orders", async (status) => {
    const o = await order(status);
    const input = { orderId: o.id, sellerId: ids.sellers[0]!, actorId: owners[0]! };
    await expect(createSellerShipment(input)).rejects.toThrow(/eligible/i);
    await expect(advanceSellerOrderItems({ ...input, status: "PROCESSING" })).rejects.toThrow(/not released/i);
    expect(await db.shipment.count({ where: { orderId: o.id } })).toBe(0);
    expect(await db.auditLog.count({ where: { entityId: o.id } })).toBe(0);
  });

  it("refuses empty and partially terminal seller lines without rewriting closed lines", async () => {
    const empty = await order("CONFIRMED", []);
    const input = { sellerId: ids.sellers[0]!, actorId: owners[0]! };
    await expect(createSellerShipment({ ...input, orderId: empty.id })).rejects.toThrow(/not found/i);
    await expect(advanceSellerOrderItems({ ...input, orderId: empty.id, status: "PROCESSING" })).rejects.toThrow(/does not contain/i);
    const partial = await order("CONFIRMED", [0, 0]);
    await db.orderItem.update({ where: { id: partial.items[0]!.id }, data: { status: "REFUNDED" } });
    await expect(createSellerShipment({ ...input, orderId: partial.id })).rejects.toThrow(/eligible/i);
    await expect(advanceSellerOrderItems({ ...input, orderId: partial.id, status: "PROCESSING" })).rejects.toThrow(/not in a seller-fulfillment state/i);
    expect((await db.orderItem.findUniqueOrThrow({ where: { id: partial.items[0]!.id } })).status).toBe("REFUNDED");
    expect((await db.orderItem.findUniqueOrThrow({ where: { id: partial.items[1]!.id } })).status).toBe("CONFIRMED");
  });

  it("does not let a returned line hold back the rest of the same seller's lines", async () => {
    const o = await order("DELIVERED", [0, 0]);
    await db.orderItem.update({ where: { id: o.items[0]!.id }, data: { status: "RETURNED" } });
    const input = { orderId: o.id, sellerId: ids.sellers[0]!, actorId: owners[0]! };
    await expect(createSellerShipment({ ...input, trackingNumber: "AFTER-RETURN" })).resolves.toMatchObject({ status: "DELIVERED" });
    await advanceSellerOrderItems({ ...input, status: "DELIVERED" });
    const lines = await db.orderItem.findMany({ where: { orderId: o.id }, select: { status: true } });
    expect(lines.map((line) => line.status).sort()).toEqual(["DELIVERED", "RETURNED"]);
    await db.shipment.deleteMany({ where: { orderId: o.id } });
  });

  it("serializes buyer return retries and supports the receive-before-refund path", async () => {
    const o = await order("DELIVERED");
    const outcomes = await Promise.allSettled([createCustomerReturnRequests(request(o)), createCustomerReturnRequests(request(o))]);
    expect(outcomes.filter((value) => value.status === "fulfilled")).toHaveLength(1);
    expect(outcomes.filter((value) => value.status === "rejected")).toHaveLength(1);
    expect(await db.returnRequest.count({ where: { orderId: o.id } })).toBe(1);
    const ret = await db.returnRequest.findFirstOrThrow({ where: { orderId: o.id } });
    for (const status of ["APPROVED", "IN_TRANSIT", "RECEIVED", "REFUNDED"] as const) {
      await setReturnStatus({ returnId: ret.id, actorId: status === "REFUNDED" ? adminId : owners[0]!, status, refundReference: "RECEIVED-REF" });
    }
    expect(await db.refund.count({ where: { returnRequestId: ret.id } })).toBe(1);
    expect(await db.auditLog.count({ where: { entityType: "ReturnRequest", entityId: ret.id } })).toBe(5);
  });

  it.each(["CANCELLED", "REFUNDED", "RETURNED"] as const)("rejects a closed selected %s line even when the parent remains delivered", async (status) => {
    const o = await order("DELIVERED");
    await db.orderItem.update({ where: { id: o.items[0]!.id }, data: { status } });
    await expect(createCustomerReturnRequests(request(o))).rejects.toThrow("RETURN_ITEM_NOT_FOUND");
    expect(await db.returnRequest.count({ where: { orderId: o.id } })).toBe(0);
  });
});
