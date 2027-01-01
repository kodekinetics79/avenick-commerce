import { afterEach, describe, expect, it, vi } from "vitest";

// Credit notes belong to e-invoicing; here only the hand-off matters.
vi.mock("../services/zatca-issuance", async (original) => ({
  ...(await original<typeof import("../services/zatca-issuance")>()),
  reconcileCreditNotes: vi.fn(async () => []),
}));

import { integrationSuite } from "../testing/integration-db";
import { db } from "../index";
import { adminCancelAndRefundOrder, expireUnpaidBankTransferOrders } from "../services/admin-operations";
import { getFinanceOverview, getVatSummary } from "../services/finance";
import { confirmBankTransferPayment } from "../services/payments";
import { setReturnStatus } from "../services/workflow";
import { reconcileCreditNotes } from "../services/zatca-issuance";

const run = integrationSuite("sequential");
const users: string[] = [];
const companies: string[] = [];
const DAY = 24 * 60 * 60 * 1000;

const stamp = () => `${Date.now()}-${Math.floor(Math.random() * 1_000_000)}`;

async function user(role: "CONSUMER" | "SELLER_OWNER" | "ADMIN") {
  const row = await db.user.create({
    data: { email: `money-${role}-${stamp()}@example.test`, firstName: "Money", lastName: role, role, status: "ACTIVE" },
  });
  users.push(row.id);
  return row;
}

async function seller() {
  const owner = await user("SELLER_OWNER");
  const key = stamp();
  const profile = await db.sellerProfile.create({ data: {
    userId: owner.id, businessNameEn: `Money ${key}`, crNumber: `MON-${key}`,
    type: "DISTRIBUTOR", country: "AE", city: "Dubai", status: "ACTIVE",
  } });
  const category = await db.category.create({ data: { nameEn: key, nameAr: key, slug: `money-${key}` } });
  const product = await db.product.create({ data: {
    sellerId: profile.id, categoryId: category.id, sku: `MON-P-${key}`, slug: `money-product-${key}`,
    nameEn: "Money product", nameAr: "Money product", status: "ACTIVE",
  } });
  const warehouse = await db.warehouse.create({ data: { sellerId: profile.id, nameEn: key, type: "SELLER", country: "AE", city: "Dubai" } });
  const location = await db.inventoryLocation.create({ data: { warehouseId: warehouse.id, code: `L-${key}` } });
  const stock = await db.inventoryStock.create({ data: { productId: product.id, locationId: location.id, qty: 10, reservedQty: 1 } });
  return { profile, product, stock };
}

type Seller = Awaited<ReturnType<typeof seller>>;

/** One order with a 100 + 5 VAT line per seller, commission 5 each. */
async function order(input: {
  buyerId: string;
  sellers: Seller[];
  status?: "PENDING_PAYMENT" | "CONFIRMED" | "DELIVERED";
  paymentStatus?: "UNPAID" | "PAID" | "PARTIALLY_PAID" | "FAILED";
  itemStatus?: Array<"PENDING_PAYMENT" | "CONFIRMED" | "SHIPPED" | "DELIVERED">;
  shipping?: number;
  captured?: number | null;
  createdAt?: Date;
  companyId?: string;
  purchaseOrderId?: string;
  currency?: "AED" | "OMR";
}) {
  const shipping = input.shipping ?? 0;
  const total = input.sellers.length * 105 + shipping;
  const currency = input.currency ?? "AED";
  const status = input.status ?? "CONFIRMED";
  const paymentStatus = input.paymentStatus ?? "PAID";
  const captured = input.captured === undefined
    ? (paymentStatus === "PAID" || paymentStatus === "PARTIALLY_PAID" ? total : null)
    : input.captured;
  return db.order.create({
    data: {
      orderNumber: `MONEY-${stamp()}`, userId: input.buyerId, type: input.companyId ? "B2B" : "B2C",
      companyId: input.companyId, purchaseOrderId: input.purchaseOrderId,
      status, paymentStatus, paymentMethod: "BANK_TRANSFER", currency,
      subtotal: input.sellers.length * 100, vatAmount: input.sellers.length * 5, shippingAmount: shipping, total,
      shippingAddress: {}, ...(input.createdAt ? { createdAt: input.createdAt } : {}),
      items: { create: input.sellers.map((s, index) => ({
        productId: s.product.id, sellerId: s.profile.id, sku: s.product.sku, nameEn: s.product.nameEn,
        nameAr: s.product.nameAr, quantity: 1, unitPrice: 100, vatRate: 5, vatAmount: 5, total: 105,
        status: input.itemStatus?.[index] ?? status,
      })) },
      ...(captured !== null
        ? { payments: { create: { method: "BANK_TRANSFER", status: "PAID", amount: captured, currency, paidAt: new Date() } } }
        : {}),
      ...(paymentStatus !== "UNPAID"
        ? { commissions: { create: input.sellers.map((s) => ({ sellerId: s.profile.id, amount: 5, rate: 5, currency })) } }
        : {}),
    },
    include: { items: true, payments: true },
  });
}

async function payout(sellerId: string, orderId: string, status: "PENDING" | "PAID") {
  return db.sellerPayout.create({ data: {
    sellerId, amount: 100, currency: "AED", status,
    reference: status === "PAID" ? `BANK-${stamp()}` : null,
    processedAt: status === "PAID" ? new Date() : null,
    periodFrom: new Date("2026-01-01"), periodTo: new Date("2026-01-31"),
    items: { create: { orderId, amount: 105, commission: 5, net: 100 } },
  } });
}

async function purchaseOrder(buyerId: string, paymentTerms = 0) {
  const company = await db.company.create({ data: {
    nameEn: `Money Co ${stamp()}`, industry: "RETAIL", size: "SMALL", country: "AE", city: "Dubai", paymentTerms,
  } });
  companies.push(company.id);
  const po = await db.purchaseOrder.create({ data: {
    poNumber: `PO-MONEY-${stamp()}`, companyId: company.id, requesterId: buyerId, total: 105, status: "ORDERED",
  } });
  return { company, po };
}

/** A refunded return for a seller's line, for the return-path cases. */
async function receivedReturn(orderId: string, sellerId: string) {
  return db.returnRequest.create({ data: {
    returnNumber: `RET-${stamp()}`, orderId, sellerId, reason: "completed refund", status: "RECEIVED",
  } });
}

const stockOf = (id: string) => db.inventoryStock.findUniqueOrThrow({ where: { id }, select: { qty: true, reservedQty: true } });

afterEach(async () => {
  vi.mocked(reconcileCreditNotes).mockClear();
  if (!users.length) return;
  const ids = users.splice(0);
  const companyIds = companies.splice(0);
  const orders = await db.order.findMany({ where: { userId: { in: ids } }, select: { id: true } });
  const orderIds = orders.map((row) => row.id);
  const sellers = await db.sellerProfile.findMany({ where: { userId: { in: ids } }, select: { id: true } });
  const sellerIds = sellers.map((row) => row.id);
  await db.notification.deleteMany({ where: { userId: { in: ids } } });
  await db.auditLog.deleteMany({ where: { OR: [{ actorId: { in: ids } }, { entityId: { in: orderIds } }] } });
  await db.sellerFinancialAdjustment.deleteMany({ where: { orderId: { in: orderIds } } });
  await db.sellerPayout.deleteMany({ where: { sellerId: { in: sellerIds } } });
  await db.commission.deleteMany({ where: { orderId: { in: orderIds } } });
  await db.promotionRedemption.deleteMany({ where: { orderId: { in: orderIds } } });
  await db.order.deleteMany({ where: { id: { in: orderIds } } });
  await db.purchaseOrder.deleteMany({ where: { companyId: { in: companyIds } } });
  await db.company.deleteMany({ where: { id: { in: companyIds } } });
  await db.inventoryMovement.deleteMany({ where: { stock: { product: { sellerId: { in: sellerIds } } } } });
  await db.inventoryStock.deleteMany({ where: { product: { sellerId: { in: sellerIds } } } });
  await db.inventoryLocation.deleteMany({ where: { warehouse: { sellerId: { in: sellerIds } } } });
  await db.warehouse.deleteMany({ where: { sellerId: { in: sellerIds } } });
  await db.product.deleteMany({ where: { sellerId: { in: sellerIds } } });
  await db.category.deleteMany({ where: { slug: { startsWith: "money-" }, products: { none: {} } } });
  await db.sellerProfile.deleteMany({ where: { id: { in: sellerIds } } });
  await db.user.deleteMany({ where: { id: { in: ids } } });
});

run("cancel and refund a paid, undelivered order", () => {
  it("refunds the captured money, releases only unshipped stock and takes the sellers' share back", async () => {
    const [buyer, admin] = [await user("CONSUMER"), await user("ADMIN")];
    const [paid, unpaid] = [await seller(), await seller()];
    // The first seller's line has shipped (its reservation is already consumed).
    await db.inventoryStock.update({ where: { id: paid.stock.id }, data: { qty: 9, reservedQty: 0 } });
    const o = await order({ buyerId: buyer.id, sellers: [paid, unpaid], itemStatus: ["SHIPPED", "CONFIRMED"], shipping: 21 });
    const paidPayout = await payout(paid.profile.id, o.id, "PAID");
    const pendingPayout = await payout(unpaid.profile.id, o.id, "PENDING");
    const shipment = await db.shipment.create({ data: {
      shipmentNumber: `SHP-${stamp()}`, orderId: o.id, sellerId: paid.profile.id, carrier: "Aramex", status: "IN_TRANSIT",
    } });

    const input = { orderId: o.id, actorId: admin.id, refundReference: `GW-${o.orderNumber}`, reason: "Never delivered" };
    const result = await adminCancelAndRefundOrder(input);
    expect(result).toMatchObject({ status: "CANCELLED", replay: false, releasedUnits: 1, amount: "231.00" });

    await expect(db.order.findUniqueOrThrow({ where: { id: o.id } }))
      .resolves.toMatchObject({ status: "CANCELLED", paymentStatus: "REFUNDED" });
    const refunds = await db.refund.findMany({ where: { orderId: o.id } });
    expect(refunds).toHaveLength(1);
    expect(refunds[0]).toMatchObject({ returnRequestId: null, status: "COMPLETED", gatewayRef: input.refundReference });
    expect(refunds[0]!.amount.toFixed(2)).toBe("231.00");
    expect(refunds[0]!.netAmount.add(refunds[0]!.vatAmount).toFixed(2)).toBe("231.00");
    expect(reconcileCreditNotes).toHaveBeenCalledWith(o.id);

    await expect(stockOf(paid.stock.id)).resolves.toEqual({ qty: 9, reservedQty: 0 });
    await expect(stockOf(unpaid.stock.id)).resolves.toEqual({ qty: 10, reservedQty: 0 });
    for (const sellerId of [paid.profile.id, unpaid.profile.id]) {
      const sum = await db.commission.aggregate({ where: { orderId: o.id, sellerId }, _sum: { amount: true } });
      expect(Number(sum._sum.amount)).toBe(0);
    }
    const adjustments = await db.sellerFinancialAdjustment.findMany({ where: { orderId: o.id } });
    expect(adjustments).toEqual([expect.objectContaining({ sellerId: paid.profile.id, status: "OPEN" })]);
    expect(Number(adjustments[0]!.amount)).toBe(-100);
    const netted = await db.sellerPayout.findUniqueOrThrow({ where: { id: pendingPayout.id } });
    expect([netted.status, Number(netted.amount)]).toEqual(["PENDING", 0]);
    expect(Number((await db.sellerPayout.findUniqueOrThrow({ where: { id: paidPayout.id } })).amount)).toBe(100);
    await expect(db.shipment.findUniqueOrThrow({ where: { id: shipment.id } })).resolves.toMatchObject({ status: "FAILED" });
    await expect(db.notification.count({ where: { userId: buyer.id } })).resolves.toBe(1);
    await expect(db.orderStatusHistory.count({ where: { orderId: o.id, status: "CANCELLED" } })).resolves.toBe(1);

    // Same reference again is the same request, not a second refund.
    await expect(adminCancelAndRefundOrder(input)).resolves.toMatchObject({ replay: true, amount: "231.00" });
    await expect(adminCancelAndRefundOrder({ ...input, refundReference: "OTHER-REF" })).rejects.toThrow(/already cancelled/i);
    await expect(db.refund.count({ where: { orderId: o.id } })).resolves.toBe(1);
  });

  it("creates one refund when two admins cancel at once", async () => {
    const [buyer, a, b] = [await user("CONSUMER"), await user("ADMIN"), await user("ADMIN")];
    const s = await seller();
    const o = await order({ buyerId: buyer.id, sellers: [s] });
    const results = await Promise.allSettled([
      adminCancelAndRefundOrder({ orderId: o.id, actorId: a.id, refundReference: `A-${o.orderNumber}`, reason: "late" }),
      adminCancelAndRefundOrder({ orderId: o.id, actorId: b.id, refundReference: `B-${o.orderNumber}`, reason: "late" }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    await expect(db.refund.count({ where: { orderId: o.id } })).resolves.toBe(1);
    await expect(stockOf(s.stock.id)).resolves.toEqual({ qty: 10, reservedQty: 0 });
    await expect(db.sellerFinancialAdjustment.count({ where: { orderId: o.id } })).resolves.toBe(0);
  });

  it("refunds only what was captured on a partially paid order and cancels its purchase order", async () => {
    const [buyer, admin] = [await user("CONSUMER"), await user("ADMIN")];
    const s = await seller();
    const { company, po } = await purchaseOrder(buyer.id);
    const o = await order({
      buyerId: buyer.id, sellers: [s], status: "PENDING_PAYMENT", paymentStatus: "PARTIALLY_PAID",
      captured: 40, companyId: company.id, purchaseOrderId: po.id,
    });
    await expect(adminCancelAndRefundOrder({ orderId: o.id, actorId: admin.id, refundReference: `P-${o.orderNumber}`, reason: "stopped" }))
      .resolves.toMatchObject({ amount: "40.00" });
    await expect(db.purchaseOrder.findUniqueOrThrow({ where: { id: po.id } })).resolves.toMatchObject({ status: "CANCELLED" });
  });

  it("leaves no trace in GMV or output VAT, while a returned sale still nets to zero", async () => {
    const [buyer, admin] = [await user("CONSUMER"), await user("ADMIN")];
    const s = await seller();
    const figures = async () => {
      const [vat, overview] = [await getVatSummary(), await getFinanceOverview()];
      const row = vat.byCurrency.find((entry) => entry.currency === "OMR");
      const gmv = overview.gmvYear.find((entry) => entry.currency === "OMR");
      return { gross: Number(row?.gross ?? 0), vat: Number(row?.vat ?? 0), gmv: Number(gmv?.amount ?? 0) };
    };
    const before = await figures();
    const cancelled = await order({ buyerId: buyer.id, sellers: [s], currency: "OMR" });
    await adminCancelAndRefundOrder({ orderId: cancelled.id, actorId: admin.id, refundReference: `V-${cancelled.orderNumber}`, reason: "x" });
    await expect(figures()).resolves.toEqual(before);

    const returned = await order({ buyerId: buyer.id, sellers: [s], currency: "OMR", status: "DELIVERED" });
    const ret = await receivedReturn(returned.id, s.profile.id);
    await setReturnStatus({ returnId: ret.id, status: "REFUNDED", actorId: admin.id, refundReference: `W-${returned.orderNumber}` });
    await expect(figures()).resolves.toEqual(before);
  });

  it("counts issued tax invoices, whatever their ZATCA submission status", async () => {
    const buyer = await user("CONSUMER");
    const s = await seller();
    const before = (await getVatSummary()).invoiceCount;
    for (const issuedAt of [new Date(), null]) {
      const sale = await order({ buyerId: buyer.id, sellers: [s] });
      await db.taxInvoice.create({ data: {
        orderId: sale.id, sellerId: s.profile.id, invoiceNo: issuedAt ? `INV-${stamp()}` : null, issuedAt,
        totalAmount: 105, vatAmount: 5, netAmount: 100, currency: "AED",
        invoiceType: "SIMPLIFIED", submissionStatus: "DRAFT", buyerSnapshot: {}, sellerSnapshot: {},
      } });
    }
    // The summary is platform-wide. Other parallel suites may issue their own
    // invoices between the baseline and this assertion, so wait for at least the
    // one issued fixture row to become included rather than assuming isolation.
    await expect.poll(async () => (await getVatSummary()).invoiceCount, { timeout: 5_000 })
      .toBeGreaterThanOrEqual(before + 1);
  });

  it("refuses delivered, returned and unpaid orders, and non-admins", async () => {
    const [buyer, admin] = [await user("CONSUMER"), await user("ADMIN")];
    const s = await seller();
    const delivered = await order({ buyerId: buyer.id, sellers: [s], status: "DELIVERED" });
    const lineDelivered = await order({ buyerId: buyer.id, sellers: [s], itemStatus: ["DELIVERED"] });
    const returned = await order({ buyerId: buyer.id, sellers: [s] });
    await receivedReturn(returned.id, s.profile.id);
    const unpaid = await order({ buyerId: buyer.id, sellers: [s], status: "PENDING_PAYMENT", paymentStatus: "UNPAID" });
    const good = await order({ buyerId: buyer.id, sellers: [s] });
    const attempt = (orderId: string, actorId = admin.id) =>
      adminCancelAndRefundOrder({ orderId, actorId, refundReference: `X-${orderId}`, reason: "x" });

    await expect(attempt(delivered.id)).rejects.toThrow(/delivered/i);
    await expect(attempt(lineDelivered.id)).rejects.toThrow(/delivered/i);
    await expect(attempt(returned.id)).rejects.toThrow(/return/i);
    await expect(attempt(unpaid.id)).rejects.toThrow(/no payment/i);
    await expect(attempt(good.id, buyer.id)).rejects.toThrow(/admin authority/i);
    await expect(adminCancelAndRefundOrder({ orderId: good.id, actorId: admin.id, refundReference: " ", reason: "x" }))
      .rejects.toThrow(/reference/i);
    await expect(db.refund.count({ where: { order: { userId: buyer.id } } })).resolves.toBe(0);
  });
});

run("returns that give back everything", () => {
  it("marks the order refunded and leaves no phantom receivable when returns give back everything", async () => {
    const [buyer, admin] = [await user("CONSUMER"), await user("ADMIN")];
    const [a, b] = [await seller(), await seller()];
    const o = await order({ buyerId: buyer.id, sellers: [a, b], status: "DELIVERED" });
    const retA = await receivedReturn(o.id, a.profile.id);
    const retB = await receivedReturn(o.id, b.profile.id);
    await setReturnStatus({ returnId: retA.id, status: "REFUNDED", actorId: admin.id, refundReference: `A-${o.orderNumber}` });
    await expect(db.order.findUniqueOrThrow({ where: { id: o.id } })).resolves.toMatchObject({ paymentStatus: "PAID" });
    await setReturnStatus({ returnId: retB.id, status: "REFUNDED", actorId: admin.id, refundReference: `B-${o.orderNumber}` });
    await expect(db.order.findUniqueOrThrow({ where: { id: o.id } })).resolves.toMatchObject({ paymentStatus: "REFUNDED" });
    await expect(db.sellerFinancialAdjustment.count({ where: { orderId: o.id, status: "OPEN" } })).resolves.toBe(0);
    expect(vi.mocked(reconcileCreditNotes).mock.calls).toEqual([[o.id], [o.id]]);
  });
});

run("unpaid bank-transfer orders expire", () => {
  const old = () => new Date(Date.now() - 8 * DAY);

  it("cancels only overdue orders with no money against them", async () => {
    const [buyer] = [await user("CONSUMER")];
    const s = await seller();
    const unpaid = { buyerId: buyer.id, sellers: [s], status: "PENDING_PAYMENT" as const, paymentStatus: "UNPAID" as const };
    const overdue = await order({ ...unpaid, createdAt: old() });
    const fresh = await order(unpaid);
    const partly = await order({ ...unpaid, paymentStatus: "PARTIALLY_PAID", captured: 40, createdAt: old() });
    const capturedAttempt = await order({ ...unpaid, captured: 105, createdAt: old() });
    // The cached order flag is not the authority for whether money moved. A
    // stale FAILED flag with no captured attempt is cancellable; a stale flag
    // with a captured attempt is not.
    const failedNoCash = await order({ ...unpaid, paymentStatus: "FAILED", createdAt: old() });
    const staleCashAttempt = await order({ ...unpaid, paymentStatus: "FAILED", captured: 105, createdAt: old() });
    const stalePartialNoCash = await order({ ...unpaid, paymentStatus: "PARTIALLY_PAID", captured: null, createdAt: old() });
    const { company, po } = await purchaseOrder(buyer.id, 30);
    const onTerms = await order({ ...unpaid, createdAt: old(), companyId: company.id, purchaseOrderId: po.id });
    await db.promotionRedemption.create({ data: {
      promotionId: `promo-${stamp()}`, userId: buyer.id, orderId: overdue.id, discountAmount: 1, currency: "AED",
    } });

    const result = await expireUnpaidBankTransferOrders({ now: new Date(), holdDays: 7 });
    expect(result.expired).toContain(overdue.orderNumber);
    expect(result.failed).toEqual([]);
    const status = async (id: string) => (await db.order.findUniqueOrThrow({ where: { id } })).status;
    await expect(status(overdue.id)).resolves.toBe("CANCELLED");
    for (const kept of [fresh, partly, capturedAttempt, onTerms, staleCashAttempt]) await expect(status(kept.id)).resolves.toBe("PENDING_PAYMENT");
    expect(result.expired).toContain(failedNoCash.orderNumber);
    expect(result.expired).toContain(stalePartialNoCash.orderNumber);
    await expect(status(failedNoCash.id)).resolves.toBe("CANCELLED");
    await expect(status(stalePartialNoCash.id)).resolves.toBe("CANCELLED");
    await expect(stockOf(s.stock.id)).resolves.toEqual({ qty: 10, reservedQty: 0 });
    await expect(db.promotionRedemption.count({ where: { orderId: overdue.id } })).resolves.toBe(0);
    expect(await db.notification.count({
      where: { userId: buyer.id, data: { path: ["orderId"], equals: overdue.id } },
    })).toBe(1);
    expect(await db.notification.count({
      where: { userId: buyer.id, data: { path: ["orderId"], equals: failedNoCash.id } },
    })).toBe(1);
    await expect(db.orderStatusHistory.count({ where: { orderId: overdue.id, status: "CANCELLED" } })).resolves.toBe(1);
    await expect(db.auditLog.count({ where: { entityType: "Order", entityId: overdue.id } })).resolves.toBe(1);
    // A second run finds nothing left to do.
    await expect(expireUnpaidBankTransferOrders({ now: new Date(), holdDays: 7 }))
      .resolves.toMatchObject({ expired: expect.not.arrayContaining([overdue.orderNumber]) });

    // Once the agreed terms have also lapsed, the purchase-order order goes too.
    await expireUnpaidBankTransferOrders({ now: new Date(Date.now() + 23 * DAY), holdDays: 7 });
    await expect(status(onTerms.id)).resolves.toBe("CANCELLED");
    await expect(db.purchaseOrder.findUniqueOrThrow({ where: { id: po.id } })).resolves.toMatchObject({ status: "CANCELLED" });
  });

  it("never cancels an order whose transfer is being confirmed at the same moment", async () => {
    const [buyer, admin] = [await user("CONSUMER"), await user("ADMIN")];
    const s = await seller();
    const o = await order({ buyerId: buyer.id, sellers: [s], status: "PENDING_PAYMENT", paymentStatus: "UNPAID", createdAt: old() });
    const transfer = await db.payment.create({ data: {
      orderId: o.id, method: "BANK_TRANSFER", status: "UNPAID", amount: 105, currency: "AED",
    } });
    await Promise.allSettled([
      expireUnpaidBankTransferOrders({ now: new Date(), holdDays: 7 }),
      confirmBankTransferPayment({ paymentId: transfer.id, actorId: admin.id, bankReference: `TT-${o.orderNumber}`, amount: 105, valueDate: new Date() }),
    ]);
    const after = await db.order.findUniqueOrThrow({ where: { id: o.id }, include: { payments: true } });
    const paid = after.payments.some((payment) => payment.status === "PAID");
    expect([after.status === "CANCELLED", after.paymentStatus]).toEqual(paid ? [false, "PAID"] : [true, "UNPAID"]);
  });
});
