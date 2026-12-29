/**
 * A seller's payout statements must load whatever the size of their history:
 * one payout can cover more orders than a single query can name (32,767 bind
 * parameters), and the history is read a page at a time.
 */
import { afterAll, beforeAll, expect, it } from "vitest";
import { db } from "../index";
import { getSellerPayoutStatements, SELLER_PAYOUTS_PER_PAGE } from "../services/seller-payout-statements";
import { integrationDbEnabled, integrationSuite } from "../testing/integration-db";

const run = integrationSuite();
const base = `payout-scale-${Date.now()}-${Math.floor(Math.random() * 100000)}`;
const ORDERS = 33_000;
const orderId = (n: number) => `${base}-o${String(n).padStart(5, "0")}`;
const lineId = (n: number) => `${base}-l${String(n).padStart(5, "0")}`;

let buyerId = "";
let categoryId = "";
let productId = "";
const userIds: string[] = [];
const sellerIds: string[] = [];

async function user(tag: string) {
  const row = await db.user.create({ data: { email: `${base}-${tag}@example.test`, firstName: "Scale", lastName: tag, role: "CONSUMER", status: "ACTIVE" } });
  userIds.push(row.id);
  return row.id;
}

async function makeSeller(tag: string) {
  const seller = await db.sellerProfile.create({ data: {
    userId: await user(tag), businessNameEn: `${base}-${tag}`, crNumber: `${base}-${tag}`,
    type: "DISTRIBUTOR", country: "SA", city: "Riyadh", status: "ACTIVE",
  } });
  sellerIds.push(seller.id);
  return seller.id;
}

function payout(sellerId: string, day: number) {
  const date = new Date(Date.UTC(2026, 0, day));
  return db.sellerPayout.create({ data: {
    sellerId, amount: 100, currency: "SAR", periodFrom: date, periodTo: date, createdAt: date,
  } });
}

run("seller payout statements at scale", () => {
  beforeAll(async () => {
    buyerId = await user("buyer");
    const category = await db.category.create({ data: { nameEn: base, nameAr: base, slug: base } });
    categoryId = category.id;
  }, 120_000);

  afterAll(async () => {
    if (!integrationDbEnabled) return;
    await db.sellerPayout.deleteMany({ where: { sellerId: { in: sellerIds } } });
    await db.orderLinePriceTrace.deleteMany({ where: { orderItemId: { startsWith: base } } });
    await db.order.deleteMany({ where: { userId: buyerId } });
    await db.product.deleteMany({ where: { id: productId } });
    await db.category.deleteMany({ where: { id: categoryId } });
    await db.sellerProfile.deleteMany({ where: { id: { in: sellerIds } } });
    await db.user.deleteMany({ where: { id: { in: userIds } } });
  }, 120_000);

  it("loads a payout that covers more orders than one query can name", async () => {
    const sellerId = await makeSeller("large");
    const product = await db.product.create({ data: {
      sellerId, categoryId, sku: base, slug: base, nameEn: base, nameAr: base,
    } });
    productId = product.id;
    const numbers = Array.from({ length: ORDERS }, (_, n) => n);
    await db.order.createMany({ data: numbers.map((n) => ({
      id: orderId(n), orderNumber: orderId(n), userId: buyerId, type: "B2C" as const, currency: "SAR" as const,
      subtotal: 10, vatAmount: 0, total: 10, shippingAddress: {}, createdAt: new Date(Date.UTC(2026, 0, 1) + n),
    })) });
    await db.orderItem.createMany({ data: numbers.map((n) => ({
      id: lineId(n), orderId: orderId(n), productId, sellerId, sku: base, nameEn: base, nameAr: base,
      quantity: 1, unitPrice: 10, vatAmount: 0, total: 10,
    })) });
    // Discounts at both ends of the list, so each chunk has to be read.
    await db.orderLinePriceTrace.createMany({ data: [0, ORDERS - 1].map((n) => ({
      orderItemId: lineId(n), currency: "SAR" as const, couponDiscount: 2, finalUnitPrice: 10, explanation: {},
    })) });
    const { id: payoutId } = await payout(sellerId, 1);
    await db.sellerPayoutItem.createMany({ data: numbers.map((n) => ({
      payoutId, orderId: orderId(n), amount: 10, commission: 1, net: 9,
    })) });

    const [statement] = await getSellerPayoutStatements(sellerId);
    expect(statement!.lines).toHaveLength(ORDERS);
    expect(statement!.lines[0]!.discount?.toString()).toBe("2");
    expect(statement!.lines[ORDERS - 1]!.discount?.toString()).toBe("2");
    expect(statement!.linesNet.toString()).toBe(String(9 * ORDERS));
  }, 120_000);

  it("returns one page of payouts at a time, newest first", async () => {
    const sellerId = await makeSeller("paged");
    expect(SELLER_PAYOUTS_PER_PAGE).toBe(12);
    const made: string[] = [];
    for (let day = 1; day <= SELLER_PAYOUTS_PER_PAGE + 2; day += 1) made.push((await payout(sellerId, day)).id);
    const newestFirst = [...made].reverse();

    const ids = async (page?: number) => (await getSellerPayoutStatements(sellerId, page)).map((row) => row.id);
    expect(await ids()).toEqual(newestFirst.slice(0, SELLER_PAYOUTS_PER_PAGE));
    expect(await ids(2)).toEqual(newestFirst.slice(SELLER_PAYOUTS_PER_PAGE));
  });
});
