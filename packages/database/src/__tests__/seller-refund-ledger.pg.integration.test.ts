/**
 * The seller money ledger around returns. Orders, payment, settlement and
 * returns go through the real services; only catalogue/seller rows are inserted
 * directly.
 */
import { afterAll, beforeAll, expect } from "vitest";
import { it } from "vitest";
import { db } from "../index";
import { createCustomerReturnRequests } from "../services/customer-returns";
import { getFinanceOverview, getSellerFinancialPosition, getVatSummary, setPayoutStatus } from "../services/finance";
import { applyCheckoutPaymentEvent, finalizeInternalOrderPayment } from "../services/payments";
import { getSellerDashboard } from "../services/products";
import { getSellerReportTotals } from "../services/seller-reports";
import { secureCreateOrder } from "../services/secure-checkout";
import { advanceSellerOrderItems } from "../services/seller-fulfillment";
import { loadSellerPerformanceSignals } from "../services/seller-settings";
import { createSellerShipment } from "../services/seller-shipments";
import { loadSellerListingTraffic } from "../services/seller-traffic";
import { generateSellerPayouts, getSettlementBoard } from "../services/settlements";
import { setReturnStatus } from "../services/workflow";
import { integrationDbEnabled, integrationSuite } from "../testing/integration-db";

const run = integrationSuite();
const base = `ledger-${Date.now()}-${Math.floor(Math.random() * 100000)}`;
let seq = 0;
const ids = {
  users: [] as string[], sellers: [] as string[], products: [] as string[], categories: [] as string[],
  warehouses: [] as string[], locations: [] as string[], stocks: [] as string[], orders: [] as string[],
};
let buyerId = "";
let adminId = "";

async function user(role: "CONSUMER" | "SELLER_OWNER" | "ADMIN") {
  const row = await db.user.create({ data: { email: `${base}-${seq++}@example.test`, firstName: "Ledger", lastName: role, role, status: "ACTIVE" } });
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
  return { id: seller.id, ownerId, productId: product.id, stockId: stock.id };
}
type Seller = Awaited<ReturnType<typeof makeSeller>>;

async function paidOrder(lines: Array<{ seller: Seller; quantity: number }>) {
  const order = await secureCreateOrder({
    userId: buyerId, type: "B2C", currency: "SAR",
    items: lines.map((line) => ({ productId: line.seller.productId, quantity: line.quantity })),
    shippingAddress: { label: "Ledger", line1: "Ledger 1", city: "Riyadh", country: "SA" },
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

async function pay(payoutId: string) {
  await setPayoutStatus({ payoutId, status: "PROCESSING", actorId: adminId });
  await setPayoutStatus({ payoutId, status: "PAID", actorId: adminId, reference: `BANK-${payoutId}` });
}

async function deliveredOrder(seller: Seller, quantity = 1) {
  const orderId = await paidOrder([{ seller, quantity }]);
  await advance(orderId, seller, "DELIVERED");
  return orderId;
}

/** A seller who was paid for an order that was then returned: they owe that payout back. */
async function sellerInDebt(quantity = 1) {
  const seller = await makeSeller();
  const order = await deliveredOrder(seller, quantity);
  const payoutId = await settle(seller);
  await pay(payoutId);
  const debt = await payoutAmount(payoutId);
  await refundInFull(order, seller);
  expect(await openReceivable(seller.id), "setup: a refund after PAID books a receivable").toBeCloseTo(-debt, 2);
  return { seller, debt };
}

async function requestedReturn(orderId: string, seller: Seller, quantity?: number) {
  const line = await db.orderItem.findFirstOrThrow({ where: { orderId, sellerId: seller.id } });
  const [ret] = await createCustomerReturnRequests({
    userId: buyerId, orderId, reason: "ledger", selections: [{ orderItemId: line.id, quantity: quantity ?? line.quantity }],
  });
  return ret!.id;
}

async function receivedReturn(orderId: string, seller: Seller, quantity?: number, resaleable?: boolean) {
  const returnId = await requestedReturn(orderId, seller, quantity);
  await setReturnStatus({ returnId, status: "APPROVED", actorId: adminId });
  await setReturnStatus({ returnId, status: "RECEIVED", actorId: adminId, resaleable });
  return returnId;
}

const confirmRefund = (returnId: string, actorId = adminId) =>
  setReturnStatus({ returnId, status: "REFUNDED", actorId, refundReference: `REF-${returnId}` });

async function refund(orderId: string, seller: Seller, quantity?: number, resaleable?: boolean) {
  const returnId = await receivedReturn(orderId, seller, quantity, resaleable);
  await confirmRefund(returnId);
  return returnId;
}

const refundInFull = (orderId: string, seller: Seller) => refund(orderId, seller);

const stockQty = async (seller: Seller) =>
  (await db.inventoryStock.findUniqueOrThrow({ where: { id: seller.stockId } })).qty;

/** The order's and this seller's line statuses, as the buyer and seller would read them. */
async function statuses(orderId: string, seller: Seller) {
  const order = await db.order.findUniqueOrThrow({ where: { id: orderId }, include: { items: true } });
  return {
    order: order.status,
    payment: order.paymentStatus,
    line: order.items.find((item) => item.sellerId === seller.id)!.status,
  };
}

/** Sales as the dashboard and the traffic report state them. */
async function sales(seller: Seller) {
  return {
    dashboard: Number((await getSellerDashboard(seller.id)).monthRevenue),
    traffic: (await loadSellerListingTraffic(seller.id)).totals.orderedProductSales,
  };
}

function runSettlement(seller: Seller) {
  return generateSellerPayouts({
    periodFrom: new Date(Date.now() - 86_400_000), periodTo: new Date(), actorId: adminId, sellerId: seller.id,
  });
}

async function settle(seller: Seller) {
  const result = await runSettlement(seller);
  expect(result.failures, "setup: settlement run must not fail").toEqual([]);
  expect(result.payouts, "setup: settlement run must create one payout").toHaveLength(1);
  return result.payouts[0]!.payoutId;
}

const payoutAmount = async (id: string) => Number((await db.sellerPayout.findUniqueOrThrow({ where: { id } })).amount);
const payoutRow = (id: string) => db.sellerPayout.findUniqueOrThrow({ where: { id } });
const openReceivable = async (sellerId: string) => Number((await db.sellerFinancialAdjustment.aggregate({
  where: { sellerId, status: "OPEN" }, _sum: { amount: true },
}))._sum.amount ?? 0);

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

run("seller ledger: receivables are netted from the next payout", () => {
  it("deducts a receivable raised after payment from the next payout", async () => {
    const { seller, debt } = await sellerInDebt();
    await deliveredOrder(seller, 2);
    const payoutId = await settle(seller);
    const payout = await payoutRow(payoutId);

    expect(Number(payout.amount)).toBeCloseTo(2 * debt - debt, 2);
    expect(Number(payout.receivableDeducted)).toBeCloseTo(debt, 2);
    expect(await openReceivable(seller.id)).toBe(0);
  });

  it("carries a debt larger than the accrual forward instead of raising a negative payout", async () => {
    const { seller, debt } = await sellerInDebt(2);
    const unit = debt / 2;
    await deliveredOrder(seller, 1);

    const short = await runSettlement(seller);
    expect(short.payouts).toEqual([]);
    expect(short.sellersNothingPayable).toBe(1);
    expect(await openReceivable(seller.id)).toBeCloseTo(-debt, 2);

    await deliveredOrder(seller, 2);
    const payoutId = await settle(seller);
    // Both held orders are now claimed (3 units), less the 2-unit debt.
    expect(await payoutAmount(payoutId)).toBeCloseTo(unit, 2);
    expect(await openReceivable(seller.id)).toBe(0);
  });

  it("applies each receivable exactly once under concurrent settlement runs", async () => {
    const { seller, debt } = await sellerInDebt();
    await deliveredOrder(seller, 3);

    const runs = await Promise.all([runSettlement(seller), runSettlement(seller)]);
    const payouts = runs.flatMap((result) => result.payouts);
    expect(runs.flatMap((result) => result.failures)).toEqual([]);
    expect(payouts).toHaveLength(1);
    expect(await payoutAmount(payouts[0]!.payoutId)).toBeCloseTo(2 * debt, 2);
    const deducted = await db.sellerPayout.aggregate({ where: { sellerId: seller.id }, _sum: { receivableDeducted: true } });
    expect(Number(deducted._sum.receivableDeducted)).toBeCloseTo(debt, 2);
    expect(await openReceivable(seller.id)).toBe(0);
  });

  it("never drives a payout below zero when its lines are refunded after a deduction", async () => {
    const { seller, debt } = await sellerInDebt();
    const first = await deliveredOrder(seller);
    const second = await deliveredOrder(seller);
    const payoutId = await settle(seller);
    expect(await payoutAmount(payoutId)).toBeCloseTo(debt, 2);

    await refundInFull(first, seller);
    expect(await payoutAmount(payoutId)).toBe(0);
    expect(await openReceivable(seller.id)).toBe(0);

    // Nothing is left on the payout, so the second refund is owed back.
    await refundInFull(second, seller);
    expect(await payoutAmount(payoutId)).toBe(0);
    expect(await openReceivable(seller.id)).toBeCloseTo(-debt, 2);
  });

  it("nets a refund made before settlement in the order's own line, not as a debt", async () => {
    const seller = await makeSeller();
    const refunded = await deliveredOrder(seller);
    await deliveredOrder(seller);
    await refundInFull(refunded, seller);
    expect(await openReceivable(seller.id)).toBe(0);
    expect((await getSellerFinancialPosition(seller.id)).receivableCount).toBe(0);

    const payoutId = await settle(seller);
    const payout = await db.sellerPayout.findUniqueOrThrow({ where: { id: payoutId }, include: { items: true } });
    const sum = payout.items.reduce((total, item) => total + Number(item.net), 0);
    expect(Number(payout.amount)).toBeCloseTo(sum, 2);
    expect(Number(payout.receivableDeducted)).toBe(0);
  });
});

run("seller ledger: refunds reach a payout that failed", () => {
  async function twoOrderPayout() {
    const seller = await makeSeller();
    const refundedOrder = await deliveredOrder(seller);
    await deliveredOrder(seller);
    const payoutId = await settle(seller);
    return { seller, refundedOrder, payoutId, original: await payoutAmount(payoutId) };
  }
  const setStatus = (payoutId: string, status: "PROCESSING" | "FAILED") =>
    setPayoutStatus({ payoutId, status, actorId: adminId });

  it("does not pay on retry an amount refunded while the payout was FAILED", async () => {
    const { seller, refundedOrder, payoutId, original } = await twoOrderPayout();
    await setStatus(payoutId, "PROCESSING");
    await setStatus(payoutId, "FAILED");
    await refundInFull(refundedOrder, seller);
    expect((await getSellerFinancialPosition(seller.id)).payableAmount).toBeCloseTo(original / 2, 2);
    await pay(payoutId);
    expect(await payoutAmount(payoutId)).toBeCloseTo(original / 2, 2);
    expect(await openReceivable(seller.id)).toBe(0);
  });

  it("keeps the refund netted when the payout fails after it and is retried", async () => {
    const { seller, refundedOrder, payoutId, original } = await twoOrderPayout();
    await setStatus(payoutId, "PROCESSING");
    await refundInFull(refundedOrder, seller);
    await setStatus(payoutId, "FAILED");
    await pay(payoutId);
    expect(await payoutAmount(payoutId)).toBeCloseTo(original / 2, 2);
    expect(await openReceivable(seller.id)).toBe(0);
  });
});

run("seller ledger: a post-payout refund closes both halves of the clawback", () => {
  it("settles the commission reversal when its refund becomes a receivable", async () => {
    const seller = await makeSeller();
    const order = await deliveredOrder(seller);
    const payoutId = await settle(seller);
    await pay(payoutId);

    await refundInFull(order, seller);

    const commissions = await db.commission.findMany({
      where: { orderId: order, sellerId: seller.id },
      select: { amount: true, settledAt: true },
    });
    const reversal = commissions.find((row) => Number(row.amount) < 0);
    expect(reversal).toBeDefined();
    expect(reversal!.settledAt).not.toBeNull();
    const openCommission = commissions.reduce((sum, row) => sum + (row.settledAt ? 0 : Number(row.amount)), 0);
    expect(openCommission).toBeCloseTo(0, 2);
    expect(await openReceivable(seller.id)).toBeLessThan(0);
  });
});

run("seller ledger: a processing payout that fails keeps commission settlement aligned", () => {
  it("settles the reversal only when the retried payout is actually paid", async () => {
    const seller = await makeSeller();
    const order = await deliveredOrder(seller, 2);
    const payoutId = await settle(seller);
    await setPayoutStatus({ payoutId, status: "PROCESSING", actorId: adminId });
    await refund(order, seller, 1);
    const reversalBefore = await db.commission.findFirstOrThrow({
      where: { orderId: order, sellerId: seller.id, amount: { lt: 0 } },
    });
    expect(reversalBefore.settledAt).toBeNull();
    await setPayoutStatus({ payoutId, status: "FAILED", actorId: adminId });
    await pay(payoutId);
    const reversalAfter = await db.commission.findUniqueOrThrow({ where: { id: reversalBefore.id } });
    expect(reversalAfter.settledAt).not.toBeNull();
    const open = await db.commission.aggregate({
      where: { orderId: order, sellerId: seller.id, settledAt: null }, _sum: { amount: true },
    });
    expect(Number(open._sum.amount ?? 0)).toBe(0);
  });
});

run("seller ledger: the platform finance board", () => {
  it("counts a failed payout as pending and only committed debts as receivable", async () => {
    // BHD is used by no other database test, so the platform-wide figures are ours.
    const board = async () => {
      const overview = await getFinanceOverview();
      const bhd = (rows: Array<{ currency: string; amount: unknown }>) => Number(rows.find((row) => row.currency === "BHD")?.amount ?? 0);
      return { pending: bhd(overview.pendingPayouts), receivable: bhd(overview.sellerReceivables) };
    };
    const toBhd = async (orderId: string) => {
      await db.order.update({ where: { id: orderId }, data: { currency: "BHD" } });
      await db.commission.updateMany({ where: { orderId }, data: { currency: "BHD" } });
    };
    const before = await board();
    const seller = await makeSeller();
    const order = await deliveredOrder(seller);
    await toBhd(order);
    const payoutId = await settle(seller);
    const amount = await payoutAmount(payoutId);
    await setPayoutStatus({ payoutId, status: "PROCESSING", actorId: adminId });
    await setPayoutStatus({ payoutId, status: "FAILED", actorId: adminId });
    // What earlier releases booked for a refund on money never committed.
    const unsettled = await deliveredOrder(seller, 2);
    await toBhd(unsettled);
    await refund(unsettled, seller, 1);
    const earlier = await db.refund.findFirstOrThrow({ where: { orderId: unsettled } });
    await db.sellerFinancialAdjustment.create({ data: {
      sellerId: seller.id, orderId: unsettled, refundId: earlier.id, amount: -50, currency: "BHD", reason: "earlier release",
    } });

    const failed = await board();
    expect(failed.pending).toBeCloseTo(before.pending + amount, 2);
    expect(failed.receivable).toBeCloseTo(before.receivable, 2);

    await pay(payoutId);
    await refundInFull(order, seller);

    const paid = await board();
    expect(paid.pending).toBeCloseTo(before.pending, 2);
    expect(paid.receivable).toBeCloseTo(before.receivable + amount, 2);
  });
});

run("seller ledger: a payout refunded down to nothing", () => {
  it("cannot be marked paid", async () => {
    const seller = await makeSeller();
    const order = await deliveredOrder(seller);
    const payoutId = await settle(seller);
    await refundInFull(order, seller);
    expect(await payoutAmount(payoutId), "setup: the refund drained the payout").toBe(0);
    await expect(setPayoutStatus({ payoutId, status: "PROCESSING", actorId: adminId }))
      .rejects.toThrow(/nothing left to pay/i);
    // A transfer an earlier release had already started on nothing.
    await db.sellerPayout.update({ where: { id: payoutId }, data: { status: "PROCESSING" } });

    await expect(setPayoutStatus({ payoutId, status: "PAID", actorId: adminId, reference: `BANK-${payoutId}` }))
      .rejects.toThrow(/nothing left to pay/i);

    expect(await payoutRow(payoutId)).toMatchObject({ status: "PROCESSING", reference: null });
  });
});

run("seller ledger: a refund while the transfer is with the bank", () => {
  const transition = (payoutId: string, status: "PROCESSING" | "PAID" | "FAILED") =>
    setPayoutStatus({ payoutId, status, actorId: adminId, ...(status === "PAID" ? { reference: `BANK-${payoutId}` } : {}) });

  /** A two-order payout of 2 units with one of them refunded after the transfer started. */
  async function refundedInFlight() {
    const seller = await makeSeller();
    const refundedOrder = await deliveredOrder(seller);
    await deliveredOrder(seller);
    const payoutId = await settle(seller);
    const original = await payoutAmount(payoutId);
    await transition(payoutId, "PROCESSING");
    await refundInFull(refundedOrder, seller);
    return { seller, payoutId, original, unit: original / 2 };
  }

  it("leaves the amount in flight alone and takes the refund off the next payout, once", async () => {
    const { seller, payoutId, original, unit } = await refundedInFlight();
    expect(await payoutAmount(payoutId)).toBeCloseTo(original, 2);
    expect(await openReceivable(seller.id)).toBeCloseTo(-unit, 2);
    await transition(payoutId, "PAID");

    await deliveredOrder(seller, 2);
    const next = await payoutRow(await settle(seller));
    expect(Number(next.amount)).toBeCloseTo(unit, 2);
    expect(Number(next.receivableDeducted)).toBeCloseTo(unit, 2);
    expect(await openReceivable(seller.id)).toBe(0);
  });

  it("takes the refund off the payout when the transfer fails, and not again later", async () => {
    const { seller, payoutId, unit } = await refundedInFlight();
    await transition(payoutId, "FAILED");
    const failed = await payoutRow(payoutId);
    expect(Number(failed.amount)).toBeCloseTo(unit, 2);
    expect(Number(failed.receivableDeducted)).toBeCloseTo(unit, 2);
    expect(await openReceivable(seller.id)).toBe(0);
    await pay(payoutId);
    expect(await payoutAmount(payoutId)).toBeCloseTo(unit, 2);

    await deliveredOrder(seller);
    const next = await payoutRow(await settle(seller));
    expect(Number(next.amount)).toBeCloseTo(unit, 2);
    expect(Number(next.receivableDeducted)).toBe(0);
  });

  it("owes back only the refunded part, net of its commission reversal", async () => {
    const seller = await makeSeller();
    await db.sellerProfile.update({ where: { id: seller.id }, data: { commissionRate: 10 } });
    const order = await deliveredOrder(seller, 2);
    const payoutId = await settle(seller);
    const original = await payoutAmount(payoutId);
    await transition(payoutId, "PROCESSING");

    await refund(order, seller, 1);

    const reversal = await db.commission.findFirstOrThrow({ where: { orderId: order, amount: { lt: 0 } } });
    expect(Number(reversal.amount), "setup: the refund reverses commission").toBeLessThan(0);
    expect(await openReceivable(seller.id)).toBeCloseTo(-original / 2, 2);
    await transition(payoutId, "FAILED");
    expect(await payoutAmount(payoutId)).toBeCloseTo(original / 2, 2);
    expect(await openReceivable(seller.id)).toBe(0);
  });

  it("keeps the rest of a refund larger than the failed payout as a debt", async () => {
    const { seller, debt } = await sellerInDebt();
    const order = await deliveredOrder(seller, 2);
    const payoutId = await settle(seller);
    expect(await payoutAmount(payoutId), "setup: 2 units less the 1-unit debt").toBeCloseTo(debt, 2);
    await transition(payoutId, "PROCESSING");
    await refundInFull(order, seller);

    await transition(payoutId, "FAILED");

    expect(await payoutAmount(payoutId)).toBe(0);
    expect(await openReceivable(seller.id)).toBeCloseTo(-debt, 2);
  });
});

run("seller ledger: a refunded return reaches stock, the order and the sales figures", () => {
  it("restocks and closes the order when everything comes back", async () => {
    const seller = await makeSeller();
    const order = await deliveredOrder(seller, 2);
    expect(await stockQty(seller), "setup: shipping consumed 2 units of 40").toBe(38);

    await refund(order, seller, undefined, true);

    expect(await stockQty(seller)).toBe(40);
    expect(await statuses(order, seller)).toEqual({ order: "RETURNED", payment: "REFUNDED", line: "RETURNED" });
    const movement = await db.inventoryMovement.findFirst({ where: { stockId: seller.stockId, type: "IN" } });
    expect(movement?.qty).toBe(2);
    expect(await db.orderStatusHistory.count({ where: { orderId: order, status: "RETURNED" } })).toBe(1);
  });

  it("does not restock goods the seller received but did not mark as sellable", async () => {
    const seller = await makeSeller();
    const order = await deliveredOrder(seller, 2);

    const returnId = await refund(order, seller);

    expect(await stockQty(seller)).toBe(38);
    expect(await db.inventoryMovement.count({ where: { stockId: seller.stockId, type: "IN" } })).toBe(0);
    expect(await statuses(order, seller)).toEqual({ order: "RETURNED", payment: "REFUNDED", line: "RETURNED" });
    expect(await db.refund.count({ where: { returnRequestId: returnId, status: "COMPLETED" } })).toBe(1);
  });

  it("does not restock a return that was already received before the seller could say", async () => {
    const seller = await makeSeller();
    const order = await deliveredOrder(seller, 2);
    const returnId = await requestedReturn(order, seller);
    // What a row from the earlier release looks like: RECEIVED, nothing recorded about its condition.
    await db.returnRequest.update({ where: { id: returnId }, data: { status: "RECEIVED" } });

    await confirmRefund(returnId);

    expect(await stockQty(seller)).toBe(38);
    expect(await db.inventoryMovement.count({ where: { stockId: seller.stockId, type: "IN" } })).toBe(0);
  });

  it("takes the sellable mark only when the goods are marked received", async () => {
    const seller = await makeSeller();
    const order = await deliveredOrder(seller);
    const returnId = await requestedReturn(order, seller);
    const attempt = (status: "APPROVED" | "IN_TRANSIT" | "REFUNDED") =>
      setReturnStatus({ returnId, status, actorId: adminId, resaleable: true, refundReference: `REF-${returnId}` });
    const stored = () => db.returnRequest.findUniqueOrThrow({ where: { id: returnId }, select: { status: true, resaleable: true } });

    await expect(attempt("APPROVED")).rejects.toThrow(/received/i);
    expect(await stored()).toEqual({ status: "REQUESTED", resaleable: false });
    await setReturnStatus({ returnId, status: "APPROVED", actorId: adminId });
    await expect(attempt("IN_TRANSIT")).rejects.toThrow(/received/i);
    await expect(attempt("REFUNDED")).rejects.toThrow(/received/i);
    expect(await stored()).toEqual({ status: "APPROVED", resaleable: false });

    await setReturnStatus({ returnId, status: "RECEIVED", actorId: seller.ownerId, resaleable: true });

    expect(await stored()).toEqual({ status: "RECEIVED", resaleable: true });
    const audit = await db.auditLog.findFirstOrThrow({
      where: { entityType: "ReturnRequest", entityId: returnId, after: { path: ["status"], equals: "RECEIVED" } },
    });
    expect(audit.after).toMatchObject({ resaleable: true });
  });

  it("does not count a fully refunded sale as revenue, and still counts it as shipped", async () => {
    const seller = await makeSeller();
    const order = await deliveredOrder(seller);
    expect((await sales(seller)).dashboard, "setup: the sale is counted before the refund").toBeGreaterThan(0);

    await refundInFull(order, seller);

    expect(await sales(seller)).toEqual({ dashboard: 0, traffic: 0 });
    expect(await loadSellerPerformanceSignals(seller.id)).toMatchObject({ fulfilment: { good: 1, total: 1 } });
    expect((await runSettlement(seller)).heldAccrualCount).toBe(0);
  });

  it("leaves the line and order open after a partial return and takes only that amount off sales", async () => {
    const seller = await makeSeller();
    const order = await deliveredOrder(seller, 2);
    const full = (await sales(seller)).dashboard;

    await refund(order, seller, 1, true);

    expect(await stockQty(seller)).toBe(39);
    expect(await statuses(order, seller)).toEqual({ order: "DELIVERED", payment: "PAID", line: "DELIVERED" });
    const half = await sales(seller);
    expect(half.dashboard).toBeCloseTo(full / 2, 2);
    expect(half.traffic).toBeCloseTo(full / 2, 2);

    await refund(order, seller, 1, true);

    expect(await stockQty(seller)).toBe(40);
    expect(await statuses(order, seller)).toEqual({ order: "RETURNED", payment: "REFUNDED", line: "RETURNED" });
    expect(await sales(seller)).toEqual({ dashboard: 0, traffic: 0 });
  });

  it("closes only the returning seller's line on a shared order", async () => {
    const returning = await makeSeller();
    const keeping = await makeSeller();
    const order = await paidOrder([{ seller: returning, quantity: 1 }, { seller: keeping, quantity: 1 }]);
    await advance(order, returning, "DELIVERED");
    await advance(order, keeping, "DELIVERED");
    const kept = await sales(keeping);

    await refundInFull(order, returning);

    expect(await statuses(order, returning)).toEqual({ order: "DELIVERED", payment: "PAID", line: "RETURNED" });
    expect((await statuses(order, keeping)).line).toBe("DELIVERED");
    expect(await sales(returning)).toEqual({ dashboard: 0, traffic: 0 });
    expect(await sales(keeping)).toEqual(kept);
  });

  it("is not turned into a failed payment by a late decline of another attempt", async () => {
    const seller = await makeSeller();
    const order = await deliveredOrder(seller);
    await refundInFull(order, seller);
    const attempt = await db.payment.create({ data: {
      orderId: order, method: "CREDIT_CARD", amount: 115, currency: "SAR",
      gatewayData: { checkoutPaymentId: `${base}-declined-${order}` },
    } });

    const outcome = await applyCheckoutPaymentEvent({
      eventId: `${base}-evt-${order}`, type: "payment_declined", paymentId: `${base}-declined-${order}`,
      orderId: order, paymentAttemptId: attempt.id, amount: 11500, currency: "SAR",
    });

    expect(outcome).toMatchObject({ orderChanged: false, payment: { status: "FAILED" } });
    expect(await statuses(order, seller)).toMatchObject({ order: "RETURNED", payment: "REFUNDED" });
  });

  it("does not restock goods that were refunded before they were received", async () => {
    const seller = await makeSeller();
    const order = await deliveredOrder(seller, 2);
    const returnId = await requestedReturn(order, seller);
    await setReturnStatus({ returnId, status: "APPROVED", actorId: adminId });

    await confirmRefund(returnId);

    expect(await stockQty(seller)).toBe(38);
    expect(await db.inventoryMovement.count({ where: { stockId: seller.stockId, type: "IN" } })).toBe(0);
    expect(await statuses(order, seller)).toEqual({ order: "RETURNED", payment: "REFUNDED", line: "RETURNED" });
  });

  it("closes a shared order when two admins refund both sellers at once", async () => {
    // One admin alone is already serialised by the actor lock.
    const secondAdminId = await user("ADMIN");
    for (let attempt = 0; attempt < 3; attempt++) {
      const [first, second] = [await makeSeller(), await makeSeller()];
      const order = await paidOrder([{ seller: first, quantity: 1 }, { seller: second, quantity: 1 }]);
      await advance(order, first, "DELIVERED");
      await advance(order, second, "DELIVERED");
      const returns: string[] = [];
      for (const seller of [first, second]) returns.push(await receivedReturn(order, seller));

      await Promise.all(returns.map((id, index) => confirmRefund(id, index ? secondAdminId : adminId)));

      expect(await statuses(order, first)).toEqual({ order: "RETURNED", payment: "REFUNDED", line: "RETURNED" });
      expect(await db.orderStatusHistory.count({ where: { orderId: order, status: "RETURNED" } })).toBe(1);
    }
  });

  it("takes an unitemized partial refund off sales without restocking", async () => {
    const seller = await makeSeller();
    const order = await deliveredOrder(seller);
    const full = (await sales(seller)).dashboard;
    const ret = await db.returnRequest.create({ data: {
      returnNumber: `${base}-legacy-${seq++}`, orderId: order, sellerId: seller.id,
      status: "RECEIVED", reason: "ledger", refundAmount: 15,
    } });

    await setReturnStatus({ returnId: ret.id, status: "REFUNDED", actorId: adminId, refundReference: `REF-${ret.id}` });

    expect(await stockQty(seller)).toBe(39);
    expect(await statuses(order, seller)).toEqual({ order: "DELIVERED", payment: "PAID", line: "DELIVERED" });
    const after = await sales(seller);
    expect(after.dashboard).toBeCloseTo(full - 15, 2);
    expect(after.traffic).toBeCloseTo(full - 15, 2);
  });

  it("closes a receivable left on a never-settled order once it is returned in full", async () => {
    const seller = await makeSeller();
    const order = await deliveredOrder(seller, 2);
    await refund(order, seller, 1);
    // What earlier releases booked for a refund made before settlement.
    const earlier = await db.refund.findFirstOrThrow({ where: { orderId: order } });
    const row = await db.sellerFinancialAdjustment.create({ data: {
      sellerId: seller.id, orderId: order, refundId: earlier.id, amount: -110, currency: "SAR", reason: "earlier release",
    } });

    await refund(order, seller, 1);

    expect((await db.sellerFinancialAdjustment.findUniqueOrThrow({ where: { id: row.id } })).status).toBe("APPLIED");
  });

  it("subtracts a full refund from platform GMV and VAT once, not twice", async () => {
    // BHD is used by no other database test, so the platform-wide figures are ours.
    const platform = async () => ({
      gmv: Number((await getFinanceOverview()).gmvMonth.find((row) => row.currency === "BHD")?.amount ?? 0),
      vat: Number((await getVatSummary()).byCurrency.find((row) => row.currency === "BHD")?.vat ?? 0),
    });
    const before = await platform();
    const seller = await makeSeller();
    const order = await deliveredOrder(seller);
    await db.order.update({ where: { id: order }, data: { currency: "BHD" } });
    await db.commission.updateMany({ where: { orderId: order }, data: { currency: "BHD" } });
    expect((await platform()).gmv, "setup: the sale is in platform GMV").toBeCloseTo(before.gmv + 115, 2);

    await refundInFull(order, seller);

    const after = await platform();
    expect(after.gmv).toBeCloseTo(before.gmv, 2);
    expect(after.vat).toBeCloseTo(before.vat, 2);
  });
});

run("seller ledger: a refund debt is taken off a payout that already exists", () => {
  const move = (payoutId: string, status: "PROCESSING" | "PAID" | "FAILED") =>
    setPayoutStatus({ payoutId, status, actorId: adminId, ...(status === "PAID" ? { reference: `BANK-${payoutId}` } : {}) });
  const takenByAudit = async (payoutId: string) => (await db.auditLog.findMany({
    where: { entityType: "SellerPayout", entityId: payoutId, action: { not: "CREATE" } }, orderBy: { createdAt: "asc" },
  })).flatMap((row) => (row.after as { receivableDeducted?: string }).receivableDeducted ?? []);

  /** A paid order, then a payout for a second order, generated before the first one is refunded. */
  async function paidThenWaiting(paidUnits: number, waitingUnits: number) {
    const seller = await makeSeller();
    const paidOrderId = await deliveredOrder(seller, paidUnits);
    const paidPayout = await settle(seller);
    await pay(paidPayout);
    const paidAmount = await payoutAmount(paidPayout);
    await deliveredOrder(seller, waitingUnits);
    const payoutId = await settle(seller);
    return { seller, paidOrderId, payoutId, unit: paidAmount / paidUnits };
  }

  const shownAsPending = async (seller: Seller) => ({
    dashboard: Number((await getSellerDashboard(seller.id)).pendingPayoutAmount),
    reports: Number((await getSellerReportTotals(seller.id)).pendingPayoutByCurrency[0]?.amount ?? 0),
  });
  const both = (amount: number) => ({ dashboard: expect.closeTo(amount, 2), reports: expect.closeTo(amount, 2) });

  it("shows the seller as pending only what will reach them, before and after the transfer starts", async () => {
    const { seller, paidOrderId, payoutId, unit } = await paidThenWaiting(1, 2);
    await refundInFull(paidOrderId, seller);
    expect(await shownAsPending(seller)).toEqual(both(unit));
    await move(payoutId, "PROCESSING");
    expect(await shownAsPending(seller)).toEqual(both(unit));
  });

  it("shows nothing pending, never a negative figure, when the debt is larger than what waits", async () => {
    const { seller, paidOrderId } = await paidThenWaiting(2, 1);
    await refundInFull(paidOrderId, seller);
    expect(await shownAsPending(seller)).toEqual(both(0));
  });

  it("still shows a transfer already under way in full, because it is sent in full", async () => {
    const { seller, paidOrderId, payoutId, unit } = await paidThenWaiting(1, 2);
    await move(payoutId, "PROCESSING");
    await refundInFull(paidOrderId, seller);
    expect(await shownAsPending(seller)).toEqual(both(2 * unit));
  });

  const boardRow = async (payoutId: string) =>
    (await getSettlementBoard({ page: 1, limit: 500 })).payouts.find((payout) => payout.id === payoutId)!;

  it("tells the board what starting a waiting payout will record, before anyone sends money", async () => {
    const { seller, paidOrderId, payoutId, unit } = await paidThenWaiting(1, 2);
    await refundInFull(paidOrderId, seller);
    // Debt in another currency does not come off a SAR payout.
    const refund = await db.refund.create({ data: {
      orderId: paidOrderId, amount: 1, netAmount: 1, vatAmount: 0, reason: "other currency", status: "COMPLETED",
    } });
    await db.sellerFinancialAdjustment.create({ data: {
      sellerId: seller.id, orderId: paidOrderId, refundId: refund.id, amount: -1, currency: "USD", reason: "other currency",
    } });

    const shown = await boardRow(payoutId);
    expect(Number(shown.debtAtStart)).toBeCloseTo(unit, 2);
    expect(shown.debtShared).toBe(false);

    await move(payoutId, "PROCESSING");
    const sent = await payoutRow(payoutId);
    expect(Number(sent.amount)).toBeCloseTo(Number(shown.amount.sub(shown.debtAtStart)), 2);
    expect(Number(sent.receivableDeducted)).toBeCloseTo(Number(shown.debtAtStart), 2);
    // A transfer under way is sent as it stands.
    expect(Number((await boardRow(payoutId)).debtAtStart)).toBe(0);
  });

  it("shows no debt on a payout when the seller only owes in another currency", async () => {
    const { seller, paidOrderId, payoutId } = await paidThenWaiting(1, 2);
    const refund = await db.refund.create({ data: {
      orderId: paidOrderId, amount: 1, netAmount: 1, vatAmount: 0, reason: "other currency", status: "COMPLETED",
    } });
    await db.sellerFinancialAdjustment.create({ data: {
      sellerId: seller.id, orderId: paidOrderId, refundId: refund.id, amount: -1, currency: "USD", reason: "other currency",
    } });
    expect(Number((await boardRow(payoutId)).debtAtStart)).toBe(0);
  });

  it("shows a FAILED payout the debt its retry will take, never more than the payout", async () => {
    const { seller, paidOrderId, payoutId, unit } = await paidThenWaiting(2, 1);
    await move(payoutId, "PROCESSING");
    await move(payoutId, "FAILED");
    await refundInFull(paidOrderId, seller);
    expect(Number((await boardRow(payoutId)).debtAtStart)).toBeCloseTo(unit, 2);
  });

  it("marks a debt that two waiting payouts share, since it comes off only once", async () => {
    const { seller, paidOrderId, payoutId, unit } = await paidThenWaiting(1, 2);
    await deliveredOrder(seller);
    const secondPayoutId = await settle(seller);
    await refundInFull(paidOrderId, seller);

    for (const id of [payoutId, secondPayoutId]) {
      const row = await boardRow(id);
      expect(row.debtShared).toBe(true);
      expect(Number(row.debtAtStart)).toBeCloseTo(unit, 2);
    }
  });

  it("takes only its own orders' debt off a transfer that fails", async () => {
    const { seller, paidOrderId, payoutId, unit } = await paidThenWaiting(1, 2);
    await move(payoutId, "PROCESSING");
    await refundInFull(paidOrderId, seller);

    await move(payoutId, "FAILED");
    const failed = await payoutRow(payoutId);
    expect(Number(failed.amount)).toBeCloseTo(2 * unit, 2);
    expect(Number(failed.receivableDeducted)).toBe(0);
    expect(await openReceivable(seller.id)).toBeCloseTo(-unit, 2);
  });

  it("takes it off a PENDING payout before the transfer starts, and only once", async () => {
    const { seller, paidOrderId, payoutId, unit } = await paidThenWaiting(1, 2);
    await refundInFull(paidOrderId, seller);

    await move(payoutId, "PROCESSING");
    const sent = await payoutRow(payoutId);
    expect(sent.status).toBe("PROCESSING");
    expect(Number(sent.amount)).toBeCloseTo(unit, 2);
    expect(Number(sent.receivableDeducted)).toBeCloseTo(unit, 2);
    expect(await openReceivable(seller.id)).toBe(0);
    expect((await takenByAudit(payoutId)).map(Number)).toEqual([expect.closeTo(unit, 2)]);

    // A second attempt at the same transfer takes nothing more.
    await move(payoutId, "FAILED");
    await move(payoutId, "PROCESSING");
    await move(payoutId, "PAID");
    const paid = await payoutRow(payoutId);
    expect(Number(paid.amount)).toBeCloseTo(unit, 2);
    expect(Number(paid.receivableDeducted)).toBeCloseTo(unit, 2);

    // Nor does the next settlement run.
    await deliveredOrder(seller);
    const next = await payoutRow(await settle(seller));
    expect(Number(next.amount)).toBeCloseTo(unit, 2);
    expect(Number(next.receivableDeducted)).toBe(0);
  });

  it("takes it off a FAILED payout before the transfer is retried", async () => {
    const { seller, paidOrderId, payoutId, unit } = await paidThenWaiting(1, 2);
    await move(payoutId, "PROCESSING");
    await move(payoutId, "FAILED");
    await refundInFull(paidOrderId, seller);

    await pay(payoutId);
    expect(await payoutAmount(payoutId)).toBeCloseTo(unit, 2);
    expect(await openReceivable(seller.id)).toBe(0);
  });

  it("takes off a FAILED payout the debt an earlier release left for one of its own orders", async () => {
    const seller = await makeSeller();
    const refundedOrder = await deliveredOrder(seller);
    await deliveredOrder(seller);
    const payoutId = await settle(seller);
    const unit = (await payoutAmount(payoutId)) / 2;
    await move(payoutId, "PROCESSING");
    await move(payoutId, "FAILED");
    // That release booked the debt and left the failed payout at its full amount.
    const refundRow = await db.refund.create({ data: {
      orderId: refundedOrder, amount: unit, netAmount: unit, vatAmount: 0, reason: "earlier release", status: "COMPLETED",
    } });
    await db.sellerFinancialAdjustment.create({ data: {
      sellerId: seller.id, orderId: refundedOrder, refundId: refundRow.id, amount: -unit, currency: "SAR", reason: "earlier release",
    } });

    await pay(payoutId);
    expect(await payoutAmount(payoutId)).toBeCloseTo(unit, 2);
    expect(await openReceivable(seller.id)).toBe(0);
  });

  it("takes nothing extra when the refunded order is inside the payout itself", async () => {
    const seller = await makeSeller();
    const refundedOrder = await deliveredOrder(seller);
    await deliveredOrder(seller);
    const payoutId = await settle(seller);
    const unit = (await payoutAmount(payoutId)) / 2;
    await refundInFull(refundedOrder, seller);

    await pay(payoutId);
    const paid = await payoutRow(payoutId);
    expect(Number(paid.amount)).toBeCloseTo(unit, 2);
    expect(Number(paid.receivableDeducted)).toBe(0);
    expect(await openReceivable(seller.id)).toBe(0);
  });

  it("starts no transfer when the debt takes the whole payout, and keeps the rest of the debt", async () => {
    const { seller, paidOrderId, payoutId, unit } = await paidThenWaiting(2, 1);
    await refundInFull(paidOrderId, seller);

    await expect(move(payoutId, "PROCESSING")).rejects.toThrow(/refund debt.*no transfer was started/i);
    const used = await payoutRow(payoutId);
    expect(used).toMatchObject({ status: "PENDING", beneficiarySnapshot: null });
    expect(Number(used.amount)).toBe(0);
    expect(Number(used.receivableDeducted)).toBeCloseTo(unit, 2);
    expect(await openReceivable(seller.id)).toBeCloseTo(-unit, 2);
    expect((await takenByAudit(payoutId)).map(Number)).toEqual([expect.closeTo(unit, 2)]);

    // Asking again changes nothing.
    await expect(move(payoutId, "PROCESSING")).rejects.toThrow(/nothing left to pay/i);
    expect(await openReceivable(seller.id)).toBeCloseTo(-unit, 2);

    // The rest of the debt comes off what the seller earns next.
    await deliveredOrder(seller, 2);
    const next = await payoutRow(await settle(seller));
    expect(Number(next.amount)).toBeCloseTo(unit, 2);
    expect(Number(next.receivableDeducted)).toBeCloseTo(unit, 2);
    expect(await openReceivable(seller.id)).toBe(0);
  });

  it("starts no transfer when the debt is exactly the size of the payout", async () => {
    const { seller, paidOrderId, payoutId } = await paidThenWaiting(1, 1);
    await refundInFull(paidOrderId, seller);

    await expect(move(payoutId, "PROCESSING")).rejects.toThrow(/no transfer was started/i);
    expect(await payoutRow(payoutId)).toMatchObject({ status: "PENDING" });
    expect(await payoutAmount(payoutId)).toBe(0);
    expect(await openReceivable(seller.id)).toBe(0);
  });

  it("leaves a debt in another currency off the payout", async () => {
    const { seller, paidOrderId, payoutId, unit } = await paidThenWaiting(1, 2);
    await refundInFull(paidOrderId, seller);
    await db.sellerFinancialAdjustment.updateMany({ where: { sellerId: seller.id }, data: { currency: "BHD" } });

    await move(payoutId, "PROCESSING");
    expect(await payoutAmount(payoutId)).toBeCloseTo(2 * unit, 2);
    expect(await openReceivable(seller.id)).toBeCloseTo(-unit, 2);
  });
});
