import { afterAll, beforeAll, expect, it } from "vitest";
import { db, createCustomerReturnRequests, type ReturnStatus } from "../index";
import { setReturnStatus } from "../services/workflow";
import { generateSellerPayouts } from "../services/settlements";
import { integrationSuite } from "../testing/integration-db";
import { customerBoundaryFixture } from "./helpers/customer-boundary-fixture";

const run = integrationSuite();
run("customer return line quantity accounting", () => {
  let f: Awaited<ReturnType<typeof customerBoundaryFixture>>;
  beforeAll(async () => { f = await customerBoundaryFixture(); });
  afterAll(async () => { await f?.cleanup(); });
  const request = (orderId: string, orderItemId: string, quantity: number, userId?: string) =>
    createCustomerReturnRequests({ userId: userId ?? f.buyer.id, orderId, reason: "Damaged", selections: [{ orderItemId, quantity }] });

  it("allows the remaining 4 after 1 of 5 is refunded, then refuses any further units", async () => {
    const order = await f.order();
    const item = order.items[0]!;
    const [first] = await request(order.id, item.id, 1);
    await setReturnStatus({ returnId: first!.id, actorId: f.owner.id, status: "APPROVED" });
    await setReturnStatus({ returnId: first!.id, actorId: f.owner.id, status: "REFUNDED", refundReference: `local-${first!.id}` });
    expect((await db.refund.findUniqueOrThrow({ where: { returnRequestId: first!.id } })).amount.toNumber()).toBe(105);
    const second = await request(order.id, item.id, 4);
    expect(second).toHaveLength(1);
    expect(second[0]!.refundAmount!.toNumber()).toBe(420);
    await expect(request(order.id, item.id, 1)).rejects.toThrow("RETURN_QUANTITY_ALREADY_RETURNED");
    const claimed = await db.returnRequestItem.aggregate({ where: { orderItemId: item.id, returnRequest: { status: { not: "REJECTED" } } }, _sum: { quantity: true } });
    expect(claimed._sum.quantity).toBe(5);
    expect(await db.returnRequest.count({ where: { orderId: order.id } })).toBe(2);
  });

  it.each(["REQUESTED", "APPROVED", "IN_TRANSIT", "RECEIVED", "REFUNDED"] as ReturnStatus[])("counts %s quantities while permitting the rest", async (status) => {
    const order = await f.order();
    const [prior] = await request(order.id, order.items[0]!.id, 1);
    await db.returnRequest.update({ where: { id: prior!.id }, data: { status } });
    await expect(request(order.id, order.items[0]!.id, 5)).rejects.toThrow("RETURN_QUANTITY_ALREADY_RETURNED");
    await expect(request(order.id, order.items[0]!.id, 4)).resolves.toHaveLength(1);
  });

  it("releases the full quantity after a rejected return", async () => {
    const order = await f.order();
    const [prior] = await request(order.id, order.items[0]!.id, 5);
    await setReturnStatus({ returnId: prior!.id, actorId: f.owner.id, status: "REJECTED" });
    await expect(request(order.id, order.items[0]!.id, 5)).resolves.toHaveLength(1);
  });

  it("serializes concurrent claims so two requests cannot consume more than five units", async () => {
    const order = await f.order();
    const outcomes = await Promise.allSettled([
      request(order.id, order.items[0]!.id, 4),
      request(order.id, order.items[0]!.id, 4),
    ]);
    expect(outcomes.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    const rejected = outcomes.find((result) => result.status === "rejected") as PromiseRejectedResult;
    expect(rejected.reason.message).toBe("RETURN_QUANTITY_ALREADY_RETURNED");
    await expect(request(order.id, order.items[0]!.id, 1)).resolves.toHaveLength(1);
    expect((await db.returnRequestItem.aggregate({ where: { orderItemId: order.items[0]!.id }, _sum: { quantity: true } }))._sum.quantity).toBe(5);
  });

  it("accounts independently for lines of the same seller and keeps requests seller-isolated", async () => {
    const order = await f.order({ lines: [{}, {}, { seller: 1 }] });
    const firstSellerItems = order.items.filter((item) => item.sellerId === f.sellers[0]!.id);
    const otherSellerItem = order.items.find((item) => item.sellerId === f.sellers[1]!.id)!;
    await request(order.id, firstSellerItems[0]!.id, 5);
    const created = await createCustomerReturnRequests({ userId: f.buyer.id, orderId: order.id, reason: "Damaged", selections: [
      { orderItemId: firstSellerItems[1]!.id, quantity: 2 }, { orderItemId: otherSellerItem.id, quantity: 3 },
    ] });
    expect(created).toHaveLength(2);
    for (const ret of created) {
      const items = await db.returnRequestItem.findMany({ where: { returnRequestId: ret.id }, include: { orderItem: true } });
      expect(items).toHaveLength(1);
      expect(items[0]!.orderItem.sellerId).toBe(ret.sellerId);
    }
  });

  it("does not reopen seller lines covered by a legacy unitemized refund", async () => {
    const order = await f.order({ lines: [{}, { seller: 1 }] });
    const own = order.items.find((item) => item.sellerId === f.sellers[0]!.id)!;
    const other = order.items.find((item) => item.sellerId === f.sellers[1]!.id)!;
    await db.returnRequest.create({ data: {
      orderId: order.id, sellerId: own.sellerId, returnNumber: `legacy-${order.id}`,
      reason: "Legacy full-seller refund", status: "REFUNDED", refundAmount: 525,
    } });
    await expect(request(order.id, own.id, 1)).rejects.toThrow("RETURN_QUANTITY_ALREADY_RETURNED");
    await expect(request(order.id, other.id, 5)).resolves.toHaveLength(1);
  });

  it("retains personal ownership and former-company-member denial", async () => {
    const personal = await f.order();
    await expect(request(personal.id, personal.items[0]!.id, 1, f.colleague.id)).rejects.toThrow("RETURN_ORDER_NOT_FOUND");
    const company = await f.order({ companyId: f.companies[0]!.id });
    await request(company.id, company.items[0]!.id, 1, f.colleague.id);
    await db.companyMember.update({ where: { userId: f.buyer.id }, data: { isActive: false } });
    await expect(request(company.id, company.items[0]!.id, 1)).rejects.toThrow("RETURN_COMPANY_MEMBERSHIP_REQUIRED");
    expect(await db.returnRequest.count({ where: { orderId: personal.id } })).toBe(0);
    expect(await db.returnRequest.count({ where: { orderId: company.id } })).toBe(1);
  });

  // 3 x 1.10 + 5% VAT: line total 3.47, VAT 0.17. A third of either does not
  // round to a figure that adds back up to the whole.
  it.each([
    { commission: 0.17, what: "the line total" },
    { commission: 0.1, what: "the commission" },
  ])("returns a line one unit at a time without refunding past $what", async ({ commission }) => {
    const order = await f.order({ lines: [{ quantity: 3 }] });
    const item = order.items[0]!;
    await db.orderItem.update({ where: { id: item.id }, data: { unitPrice: 1.1, vatAmount: 0.17, total: 3.47 } });
    await db.order.update({ where: { id: order.id }, data: { subtotal: 3.3, vatAmount: 0.17, total: 3.47 } });
    await db.commission.create({ data: { orderId: order.id, sellerId: item.sellerId, amount: commission, rate: 5, currency: "AED" } });
    const admin = await db.user.create({ data: { email: `returns-admin-${order.id}@example.test`, firstName: "Returns", lastName: "Admin", role: "ADMIN", status: "ACTIVE" } });

    try {
      for (let unit = 0; unit < 3; unit += 1) {
        const [ret] = await request(order.id, item.id, 1);
        await setReturnStatus({ returnId: ret!.id, actorId: f.owner.id, status: "APPROVED" });
        await setReturnStatus({ returnId: ret!.id, actorId: f.owner.id, status: "REFUNDED", refundReference: `local-${ret!.id}` });
      }

      const refunded = await db.refund.aggregate({ where: { orderId: order.id }, _sum: { amount: true, vatAmount: true, netAmount: true } });
      expect(refunded._sum.amount!.toFixed(2)).toBe("3.47");
      expect(refunded._sum.vatAmount!.toFixed(2)).toBe("0.17");
      expect(refunded._sum.netAmount!.toFixed(2)).toBe("3.30");
      const commissions = await db.commission.aggregate({ where: { orderId: order.id }, _sum: { amount: true } });
      expect(commissions._sum.amount!.toFixed(2)).toBe("0.00");

      // A fully refunded order must net to nothing, not hold the seller's payout.
        const run = await generateSellerPayouts({ periodFrom: new Date(Date.now() - 3_600_000), periodTo: new Date(), actorId: admin.id, sellerId: item.sellerId });
        expect(run.failures).toEqual([]);
    } finally {
      await db.commission.deleteMany({ where: { orderId: order.id } });
      await db.auditLog.deleteMany({ where: { actorId: admin.id } });
      await db.user.delete({ where: { id: admin.id } });
    }
  });
});
