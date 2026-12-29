/**
 * The seller dashboard's "Order lines to fulfil" and pending-payout figures.
 * The first case places and pays a real order through the services; the others
 * set line and order states directly to cover each boundary of the count.
 */
import { afterAll, beforeAll, expect } from "vitest";
import { it } from "vitest";
import { db } from "../index";
import { finalizeInternalOrderPayment } from "../services/payments";
import { getSellerDashboard } from "../services/products";
import { secureCreateOrder } from "../services/secure-checkout";
import { getSellerLinesToFulfil } from "../services/seller-fulfillment";
import { integrationDbEnabled, integrationSuite } from "../testing/integration-db";
import { sellerTask7Fixture } from "./helpers/seller-task7-fixture";

const run = integrationSuite();
const base = `dash-count-${Date.now()}-${Math.floor(Math.random() * 100000)}`;
let seq = 0;
const ids = {
  users: [] as string[], sellers: [] as string[], products: [] as string[], categories: [] as string[],
  warehouses: [] as string[], locations: [] as string[], stocks: [] as string[], orders: [] as string[],
};
let buyerId = "";

async function user(role: "CONSUMER" | "SELLER_OWNER") {
  const row = await db.user.create({ data: { email: `${base}-${seq++}@example.test`, firstName: "Count", lastName: role, role, status: "ACTIVE" } });
  ids.users.push(row.id);
  return row.id;
}

async function makeSeller() {
  const tag = `${base}-${seq++}`;
  const ownerId = await user("SELLER_OWNER");
  const seller = await db.sellerProfile.create({ data: {
    userId: ownerId, businessNameEn: tag, crNumber: tag, type: "DISTRIBUTOR", country: "SA", city: "Riyadh", status: "ACTIVE",
    bankDetails: { iban: "SA0380000000608010167519", bankName: "Audit Bank", accountName: tag, updatedAt: "2026-01-01T00:00:00.000Z" },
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
    shippingAddress: { label: "Audit", line1: "Audit 1", city: "Riyadh", country: "SA" },
    paymentMethod: "MOCK", idempotencyKey: `${base}-order-${seq++}`,
  } as Parameters<typeof secureCreateOrder>[0]);
  ids.orders.push(order.id);
  await finalizeInternalOrderPayment({ orderId: order.id, method: "MOCK", pilotMockAllowed: true, actorId: buyerId });
  return order.id;
}

beforeAll(async () => {
  if (!integrationDbEnabled()) return;
  buyerId = await user("CONSUMER");
});

const fixtures: Awaited<ReturnType<typeof sellerTask7Fixture>>[] = [];
async function fixture() {
  const f = await sellerTask7Fixture();
  fixtures.push(f);
  return f;
}

afterAll(async () => {
  if (!integrationDbEnabled()) return;
  for (const f of fixtures.splice(0).reverse()) await f.cleanup();
  const orderId = { in: ids.orders };
  const items = await db.orderItem.findMany({ where: { orderId }, select: { id: true } });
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

run("seller dashboard counts", () => {
  it("counts a newly paid CONFIRMED line as a line to fulfil", async () => {
    const seller = await makeSeller();
    const order = await paidOrder([{ seller, quantity: 1 }]);
    const line = await db.orderItem.findFirstOrThrow({ where: { orderId: order } });
    expect(line.status, "setup: paid line is awaiting fulfilment").toBe("CONFIRMED");
    expect((await getSellerDashboard(seller.id)).pendingOrders).toBe(1);
  });

  it("counts and lists only this seller's unshipped lines on orders released for fulfilment", async () => {
    const f = await fixture();
    const other = await fixture();
    const p = await f.product();
    const confirmed = await f.order(p.id, { lineStatus: "CONFIRMED" });
    const processing = await f.order(p.id, { status: "PROCESSING", lineStatus: "PROCESSING" });
    await f.order(p.id, { status: "SHIPPED", lineStatus: "SHIPPED" });
    await f.order(p.id, { status: "DELIVERED", lineStatus: "DELIVERED" });
    await f.order(p.id, { lineStatus: "CANCELLED" });
    // Lines are CONFIRMED by default before payment; the order is not released.
    await f.order(p.id, { status: "PENDING_PAYMENT", paymentStatus: "UNPAID", lineStatus: "CONFIRMED" });
    await f.order(p.id, { status: "CANCELLED", lineStatus: "CONFIRMED" });
    await other.order((await other.product()).id, { lineStatus: "CONFIRMED" });

    expect((await getSellerDashboard(f.seller.id)).pendingOrders).toBe(2);
    const list = await getSellerLinesToFulfil(f.seller.id);
    expect(list.total).toBe(2);
    expect(list.lines.map((line) => line.order.id).sort()).toEqual([confirmed.id, processing.id].sort());
  });

  it("keeps a failed payout, which is still owed and retried, in the pending figure", async () => {
    const f = await fixture();
    await f.payout("AED", 10);
    await f.payout("AED", 20, "PROCESSING");
    await f.payout("AED", 40, "FAILED");
    await f.payout("AED", 80, "PAID");
    const [pending] = (await getSellerDashboard(f.seller.id)).pendingPayoutByCurrency;
    expect(Number(pending!.amount)).toBe(70);
  });
});
