/**
 * What a seller can see of a platform discount and of what a payout covers.
 * Orders, payment, settlement and returns go through the real services; only
 * catalogue/seller/promotion rows are inserted directly.
 */
import { afterAll, beforeAll, expect, it } from "vitest";
import { db } from "../index";
import { createCustomerReturnRequests } from "../services/customer-returns";
import { setPayoutStatus } from "../services/finance";
import { finalizeInternalOrderPayment } from "../services/payments";
import { secureCreateOrder } from "../services/secure-checkout";
import { advanceSellerOrderItems } from "../services/seller-fulfillment";
import { getSellerLineDiscounts, getSellerPayoutLines, getSellerPayoutStatements } from "../services/seller-payout-statements";
import { generateSellerPayouts } from "../services/settlements";
import { setReturnStatus } from "../services/workflow";
import { integrationDbEnabled, integrationSuite } from "../testing/integration-db";

const run = integrationSuite();
const base = `discount-${Date.now()}-${Math.floor(Math.random() * 100000)}`;
let seq = 0;
const ids = {
  users: [] as string[], sellers: [] as string[], products: [] as string[], categories: [] as string[],
  warehouses: [] as string[], locations: [] as string[], stocks: [] as string[], orders: [] as string[],
  promotions: [] as string[],
};
let buyerId = "";
let adminId = "";

async function user(role: "CONSUMER" | "SELLER_OWNER" | "ADMIN") {
  const row = await db.user.create({ data: { email: `${base}-${seq++}@example.test`, firstName: "Discount", lastName: role, role, status: "ACTIVE" } });
  ids.users.push(row.id);
  return row.id;
}

async function makeSeller() {
  const tag = `${base}-${seq++}`;
  const ownerId = await user("SELLER_OWNER");
  const seller = await db.sellerProfile.create({ data: {
    userId: ownerId, businessNameEn: tag, crNumber: tag, type: "DISTRIBUTOR", country: "SA", city: "Riyadh", status: "ACTIVE",
    bankDetails: { iban: "SA0380000000608010167519", bankName: "Ledger Bank", accountName: tag, updatedAt: "2026-01-01T00:00:00.000Z" },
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
  return { id: seller.id, ownerId, productId: product.id };
}
type Seller = Awaited<ReturnType<typeof makeSeller>>;

/** 20 SAR off this product only, so no other suite's checkout is touched. */
async function discountOn(seller: Seller) {
  const promotion = await db.commercePromotion.create({ data: {
    name: `${base}-${seq++}`, type: "FIXED_AMOUNT", status: "ACTIVE", scope: "PLATFORM", currency: "SAR", value: 20,
    eligibility: { productIds: [seller.productId] },
  } });
  ids.promotions.push(promotion.id);
}

async function paidOrder(sellers: Seller[]) {
  const order = await secureCreateOrder({
    userId: buyerId, type: "B2C", currency: "SAR",
    items: sellers.map((seller) => ({ productId: seller.productId, quantity: 1 })),
    shippingAddress: { label: "Ledger", line1: "Ledger 1", city: "Riyadh", country: "SA" },
    paymentMethod: "MOCK", idempotencyKey: `${base}-order-${seq++}`,
  } as Parameters<typeof secureCreateOrder>[0]);
  ids.orders.push(order.id);
  await finalizeInternalOrderPayment({ orderId: order.id, method: "MOCK", pilotMockAllowed: true, actorId: buyerId });
  return order.id;
}

async function deliver(orderId: string, seller: Seller) {
  for (const status of ["PROCESSING", "SHIPPED", "OUT_FOR_DELIVERY", "DELIVERED"] as const) {
    await advanceSellerOrderItems({ orderId, sellerId: seller.id, status, actorId: seller.ownerId });
  }
}

async function deliveredOrder(seller: Seller) {
  const orderId = await paidOrder([seller]);
  await deliver(orderId, seller);
  return orderId;
}

async function settle(seller: Seller) {
  const result = await generateSellerPayouts({
    periodFrom: new Date(Date.now() - 86_400_000), periodTo: new Date(), actorId: adminId, sellerId: seller.id,
  });
  expect(result.failures, "setup: settlement run must not fail").toEqual([]);
  expect(result.payouts, "setup: settlement run must create one payout").toHaveLength(1);
  return result.payouts[0]!.payoutId;
}

async function refund(orderId: string, seller: Seller) {
  const line = await db.orderItem.findFirstOrThrow({ where: { orderId, sellerId: seller.id } });
  const [ret] = await createCustomerReturnRequests({
    userId: buyerId, orderId, reason: "discount", selections: [{ orderItemId: line.id, quantity: line.quantity }],
  });
  for (const status of ["APPROVED", "RECEIVED"] as const) await setReturnStatus({ returnId: ret!.id, status, actorId: adminId });
  await setReturnStatus({ returnId: ret!.id, status: "REFUNDED", actorId: adminId, refundReference: `REF-${ret!.id}` });
}

/** A seller who was paid for an order that was then returned: they owe that payout back. */
async function sellerInDebt() {
  const seller = await makeSeller();
  const orderId = await deliveredOrder(seller);
  const payoutId = await settle(seller);
  await setPayoutStatus({ payoutId, status: "PROCESSING", actorId: adminId });
  await setPayoutStatus({ payoutId, status: "PAID", actorId: adminId, reference: `BANK-${payoutId}` });
  const debt = Number((await db.sellerPayout.findUniqueOrThrow({ where: { id: payoutId } })).amount);
  await refund(orderId, seller);
  return { seller, debt };
}

async function statement(seller: Seller, payoutId: string) {
  const found = (await getSellerPayoutStatements(seller.id)).find((payout) => payout.id === payoutId);
  expect(found, "the payout is listed for its own seller").toBeDefined();
  return { ...found!, lines: await getSellerPayoutLines(seller.id, payoutId) };
}

/** The figures a seller adds up on screen. */
function addsUp(payout: Awaited<ReturnType<typeof statement>>) {
  const net = payout.lines.reduce((sum, line) => sum + Number(line.net), 0);
  expect(Number(payout.linesNet)).toBeCloseTo(net, 2);
  expect(net - Number(payout.receivableDeducted) + Number(payout.difference)).toBeCloseTo(Number(payout.amount), 2);
}

beforeAll(async () => {
  if (!integrationDbEnabled()) return;
  buyerId = await user("CONSUMER");
  adminId = await user("ADMIN");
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
  await db.promotionRedemption.deleteMany({ where: { promotionId: { in: ids.promotions } } });
  await db.commercePromotion.deleteMany({ where: { id: { in: ids.promotions } } });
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

run("platform discounts and payout contents as a seller sees them", () => {
  it("shows each seller of a shared order only the discount on their own lines", async () => {
    const discounted = await makeSeller();
    const other = await makeSeller();
    await discountOn(discounted);
    const orderId = await paidOrder([discounted, other]);
    const items = await db.orderItem.findMany({ where: { orderId } });
    const ownLine = items.find((item) => item.sellerId === discounted.id)!;
    expect(Number(ownLine.total), "setup: 100 less 20, plus 15% VAT").toBe(92);

    const own = await getSellerLineDiscounts(discounted.id, [orderId]);
    expect([...own.byLine].map(([id, value]) => [id, Number(value)])).toEqual([[ownLine.id, 20]]);
    expect(Number(own.byOrder.get(orderId))).toBe(20);

    const theirs = await getSellerLineDiscounts(other.id, [orderId]);
    expect([...theirs.byLine]).toEqual([]);
    expect([...theirs.byOrder]).toEqual([]);
  });

  it("shows no discount for a line that has no price trace", async () => {
    const seller = await makeSeller();
    await discountOn(seller);
    const orderId = await paidOrder([seller]);
    const line = await db.orderItem.findFirstOrThrow({ where: { orderId } });
    await db.orderLinePriceTrace.deleteMany({ where: { orderItemId: line.id } });

    const result = await getSellerLineDiscounts(seller.id, [orderId]);
    expect([...result.byLine]).toEqual([]);
    expect([...result.byOrder]).toEqual([]);
  });

  it("lists the orders each payout covers, with this seller's figures only", async () => {
    const discounted = await makeSeller();
    const other = await makeSeller();
    await discountOn(discounted);
    const shared = await paidOrder([discounted, other]);
    await deliver(shared, discounted);
    await deliver(shared, other);
    const payoutId = await settle(discounted);
    const otherPayoutId = await settle(other);
    const { orderNumber } = await db.order.findUniqueOrThrow({ where: { id: shared } });

    const payout = await statement(discounted, payoutId);
    expect(payout.lines.map((line) => ({ orderId: line.orderId, orderNumber: line.orderNumber, gross: Number(line.gross), discount: Number(line.discount) })))
      .toEqual([{ orderId: shared, orderNumber, gross: 92, discount: 20 }]);
    expect(Number(payout.lines[0]!.gross) - Number(payout.lines[0]!.commission)).toBeCloseTo(Number(payout.lines[0]!.net), 2);
    addsUp(payout);

    const theirs = await statement(other, otherPayoutId);
    expect(theirs.lines.map((line) => ({ gross: Number(line.gross), discount: line.discount }))).toEqual([{ gross: 115, discount: null }]);

    expect((await getSellerPayoutStatements(other.id)).map((row) => row.id)).toEqual([otherPayoutId]);
  });

  it("adds up to the payout amount after a refund debt is deducted", async () => {
    const { seller, debt } = await sellerInDebt();
    await deliveredOrder(seller);
    await deliveredOrder(seller);
    const payout = await statement(seller, await settle(seller));

    expect(Number(payout.receivableDeducted)).toBeCloseTo(debt, 2);
    expect(payout.lines).toHaveLength(2);
    expect(Number(payout.difference)).toBe(0);
    addsUp(payout);
  });

  it("states the part of a later refund the payout could not cover", async () => {
    const { seller, debt } = await sellerInDebt();
    const first = await deliveredOrder(seller);
    const second = await deliveredOrder(seller);
    const payoutId = await settle(seller);
    // Two lines of `debt` each, less `debt`: refunding both takes 2 x debt from a payout holding 1.
    await refund(first, seller);
    await refund(second, seller);

    const payout = await statement(seller, payoutId);
    expect(Number(payout.amount)).toBe(0);
    expect(Number(payout.linesNet)).toBe(0);
    expect(Number(payout.difference)).toBeCloseTo(debt, 2);
    addsUp(payout);
  });
});
