import { afterAll, beforeAll, expect, it } from "vitest";
import { db } from "../index";
import { integrationSuite } from "../testing/integration-db";
import { secureCreateOrder } from "../services/secure-checkout";

const run = integrationSuite("parallel");
const stamp = `promo-allocation-${Date.now()}-${Math.floor(Math.random() * 100000)}`;
let buyerId = "", ownerId = "", sellerId = "", categoryId = "", warehouseId = "", locationId = "", promotionId = "";
const productIds: string[] = [];

run("promotion allocation at checkout", () => {
  beforeAll(async () => {
    const [buyer, owner] = await Promise.all([
      db.user.create({ data: { email: `${stamp}-buyer@example.test`, firstName: "Buyer", lastName: "Test", role: "CONSUMER", status: "ACTIVE" } }),
      db.user.create({ data: { email: `${stamp}-owner@example.test`, firstName: "Owner", lastName: "Test", role: "SELLER_OWNER", status: "ACTIVE" } }),
    ]);
    buyerId = buyer.id; ownerId = owner.id;
    sellerId = (await db.sellerProfile.create({ data: { userId: ownerId, businessNameEn: stamp, crNumber: `P-${stamp}`, type: "DISTRIBUTOR", country: "AE", city: "Dubai", status: "ACTIVE" } })).id;
    categoryId = (await db.category.create({ data: { nameEn: stamp, nameAr: stamp, slug: stamp } })).id;
    warehouseId = (await db.warehouse.create({ data: { sellerId, nameEn: stamp, type: "SELLER", country: "AE", city: "Dubai" } })).id;
    locationId = (await db.inventoryLocation.create({ data: { warehouseId, code: stamp } })).id;
    for (let i = 0; i < 4; i++) {
      const product = await db.product.create({ data: { sellerId, categoryId, sku: `${stamp}-${i}`, slug: `${stamp}-${i}`, nameEn: stamp, nameAr: stamp, status: "ACTIVE", isB2CEnabled: true, prices: { create: { type: "B2C", currency: "AED", price: 1, vatRate: 0 } } } });
      productIds.push(product.id);
      await db.inventoryStock.create({ data: { productId: product.id, locationId, qty: 10 } });
    }
    promotionId = (await db.commercePromotion.create({ data: { name: stamp, type: "FIXED_AMOUNT", status: "ACTIVE", scope: "PLATFORM", currency: "AED", value: 0.02, eligibility: { productIds } } })).id;
  });

  afterAll(async () => {
    await db.promotionRedemption.deleteMany({ where: { promotionId } });
    const items = await db.orderItem.findMany({ where: { order: { userId: buyerId } }, select: { id: true } });
    await db.orderLinePriceTrace.deleteMany({ where: { orderItemId: { in: items.map((item) => item.id) } } });
    await db.order.deleteMany({ where: { userId: buyerId } });
    await db.commercePromotion.deleteMany({ where: { id: promotionId } });
    await db.inventoryStock.deleteMany({ where: { locationId } });
    await db.inventoryLocation.deleteMany({ where: { id: locationId } });
    await db.warehouse.deleteMany({ where: { id: warehouseId } });
    await db.product.deleteMany({ where: { id: { in: productIds } } });
    await db.category.deleteMany({ where: { id: categoryId } });
    await db.sellerProfile.deleteMany({ where: { id: sellerId } });
    await db.user.deleteMany({ where: { id: { in: [buyerId, ownerId].filter(Boolean) } } });
  });

  it("records the same two cents on the order, line traces and redemption", async () => {
    const order = await secureCreateOrder({ userId: buyerId, type: "B2C", currency: "AED", items: productIds.map((productId) => ({ productId, quantity: 1 })), shippingAddress: { label: "Office", line1: "1 Test Street", city: "Dubai", country: "AE" } });
    const items = await db.orderItem.findMany({ where: { orderId: order.id }, select: { id: true } });
    const traces = await db.orderLinePriceTrace.findMany({ where: { orderItemId: { in: items.map((item) => item.id) } } });
    const redemption = await db.promotionRedemption.findFirstOrThrow({ where: { orderId: order.id, promotionId } });
    expect(Number(order.discountAmount)).toBe(0.02);
    expect(Number(redemption.discountAmount)).toBe(0.02);
    expect(traces).toHaveLength(4);
    expect(Math.round(traces.reduce((sum, trace) => sum + Number(trace.promotionDiscount), 0) * 100)).toBe(2);
  });
});
