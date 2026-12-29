/**
 * A seller's payout statements must load whatever the size of their history:
 * the history and each payout's orders are read a page at a time, and the
 * figures for a payout cover all its orders, however many there are.
 */
import { Prisma } from "@prisma/client";
import { afterAll, beforeAll, expect, it } from "vitest";
import { db } from "../index";
import {
  getSellerPayoutLines,
  getSellerPayoutStatements,
  SELLER_PAYOUT_LINES_PER_PAGE,
  SELLER_PAYOUTS_PER_PAGE,
} from "../services/seller-payout-statements";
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

  it("sums a very large payout and reads its orders a page at a time", async () => {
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
    // One discount on the first page of orders and one on the last.
    await db.orderLinePriceTrace.createMany({ data: [0, ORDERS - 1].map((n) => ({
      orderItemId: lineId(n), currency: "SAR" as const, couponDiscount: 2, finalUnitPrice: 10, explanation: {},
    })) });
    const { id: payoutId } = await payout(sellerId, 1);
    await db.sellerPayoutItem.createMany({ data: numbers.map((n) => ({
      payoutId, orderId: orderId(n), amount: 10, commission: 1, net: 9,
    })) });

    const [statement] = await getSellerPayoutStatements(sellerId);
    expect(statement).not.toHaveProperty("lines");
    expect(statement!.lineCount).toBe(ORDERS);
    expect(statement!.gross.toString()).toBe(String(10 * ORDERS));
    expect(statement!.commission.toString()).toBe(String(ORDERS));
    expect(statement!.linesNet.toString()).toBe(String(9 * ORDERS));

    expect(SELLER_PAYOUT_LINES_PER_PAGE).toBe(100);
    const first = await getSellerPayoutLines(sellerId, payoutId);
    expect(first).toHaveLength(SELLER_PAYOUT_LINES_PER_PAGE);
    expect(first[0]!.orderId).toBe(orderId(0));
    expect(first[0]!.discount?.toString()).toBe("2");
    expect(first[1]!.discount).toBeNull();
    const last = await getSellerPayoutLines(sellerId, payoutId, ORDERS / SELLER_PAYOUT_LINES_PER_PAGE);
    expect(last).toHaveLength(SELLER_PAYOUT_LINES_PER_PAGE);
    expect(last.at(-1)!.orderId).toBe(orderId(ORDERS - 1));
    expect(last.at(-1)!.discount?.toString()).toBe("2");
  }, 120_000);

  it("states figures that match the orders read page by page, and shows them to no other seller", async () => {
    const sellerId = await makeSeller("sums");
    const otherId = await makeSeller("other");
    const numbers = Array.from({ length: 2 * SELLER_PAYOUT_LINES_PER_PAGE + 50 }, (_, n) => ORDERS + n);
    await db.order.createMany({ data: numbers.map((n) => ({
      id: orderId(n), orderNumber: orderId(n), userId: buyerId, type: "B2C" as const, currency: "SAR" as const,
      subtotal: 10, vatAmount: 0, total: 10, shippingAddress: {}, createdAt: new Date(Date.UTC(2026, 0, 1) + n),
    })) });
    const { id: payoutId } = await payout(sellerId, 1);
    await db.sellerPayoutItem.createMany({ data: numbers.map((n) => ({
      payoutId, orderId: orderId(n), amount: (n % 7) + 10.25, commission: (n % 3) + 0.1, net: (n % 7) - (n % 3) + 10.15,
    })) });

    const lines: Awaited<ReturnType<typeof getSellerPayoutLines>> = [];
    for (let page = 1; page <= 4; page += 1) lines.push(...await getSellerPayoutLines(sellerId, payoutId, page));
    expect(lines.map((line) => line.orderId)).toEqual(numbers.map(orderId));
    const sum = (key: "gross" | "commission" | "net") =>
      lines.reduce((total, line) => total.add(line[key]), new Prisma.Decimal(0)).toString();
    const [statement] = await getSellerPayoutStatements(sellerId);
    expect(statement!.lineCount).toBe(numbers.length);
    expect(statement!.gross.toString()).toBe(sum("gross"));
    expect(statement!.commission.toString()).toBe(sum("commission"));
    expect(statement!.linesNet.toString()).toBe(sum("net"));

    expect(await getSellerPayoutLines(otherId, payoutId)).toEqual([]);
    expect(await getSellerPayoutStatements(otherId)).toEqual([]);
  });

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
