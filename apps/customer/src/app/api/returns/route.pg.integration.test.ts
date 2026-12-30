import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { db, createCustomerReturnRequests } from "@avenick/database";
import { integrationSuite } from "@avenick/database/testing";
import { customerBoundaryFixture } from "../../../../../../packages/database/src/__tests__/helpers/customer-boundary-fixture";
import { setReturnStatus } from "../../../../../../packages/database/src/services/workflow";

const mocks = vi.hoisted(() => ({ auth: vi.fn(), company: vi.fn() }));
vi.mock("@/lib/auth-instance", () => ({ auth: mocks.auth }));
vi.mock("@/lib/b2b-server", () => ({ getServerB2BContext: mocks.company }));
import { GET } from "./route";
const run = integrationSuite();

run("return API remaining quantities from PostgreSQL", () => {
  let f: Awaited<ReturnType<typeof customerBoundaryFixture>>;
  beforeAll(async () => {
    f = await customerBoundaryFixture();
    mocks.auth.mockResolvedValue({ user: { id: f.buyer.id } });
    mocks.company.mockResolvedValue(null);
  });
  afterAll(async () => { await f?.cleanup(); });
  it("offers four after a real partial refund, excludes exhausted/undelivered lines and other owners", async () => {
    const order = await f.order({ lines: [{}, { quantity: 2 }, { seller: 1, quantity: 1 }, { seller: 1, status: "CANCELLED" }] });
    const own = order.items.filter((item) => item.sellerId === f.sellers[0]!.id);
    const partial = own.find((item) => item.quantity === 5)!;
    const untouched = own.find((item) => item.quantity === 2)!;
    const consumed = order.items.find((item) => item.sellerId === f.sellers[1]!.id && item.status === "DELIVERED")!;
    const [prior] = await createCustomerReturnRequests({ userId: f.buyer.id, orderId: order.id, reason: "Damaged", selections: [{ orderItemId: partial.id, quantity: 1 }] });
    await setReturnStatus({ returnId: prior!.id, actorId: f.owner.id, status: "APPROVED" });
    await setReturnStatus({ returnId: prior!.id, actorId: f.admin.id, status: "REFUNDED", refundReference: `local-${prior!.id}` });
    await createCustomerReturnRequests({ userId: f.buyer.id, orderId: order.id, reason: "Damaged", selections: [{ orderItemId: consumed.id, quantity: 1 }] });
    await f.order({ userId: f.colleague.id });
    await f.order({ companyId: f.companies[0]!.id });
    const response = await GET(new NextRequest("http://localhost/api/returns"));
    expect(response.status).toBe(200);
    const { eligibleOrders } = (await response.json()).data;
    expect(eligibleOrders).toHaveLength(1);
    expect(eligibleOrders[0].id).toBe(order.id);
    expect(eligibleOrders[0].items).toHaveLength(2);
    expect(eligibleOrders[0].items).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: partial.id, quantity: 5, remainingQuantity: 4 }),
      expect.objectContaining({ id: untouched.id, quantity: 2, remainingQuantity: 2 }),
    ]));
    await createCustomerReturnRequests({ userId: f.buyer.id, orderId: order.id, reason: "Damaged", selections: [{ orderItemId: partial.id, quantity: 4 }] });
    const after = await GET(new NextRequest("http://localhost/api/returns"));
    expect((await after.json()).data.eligibleOrders[0].items.map((item: { id: string }) => item.id)).toEqual([untouched.id]);
  });

  it("does not list seller lines already covered by a legacy unitemized refund", async () => {
    const order = await f.order({ lines: [{}, { seller: 1 }] });
    const own = order.items.find((item) => item.sellerId === f.sellers[0]!.id)!;
    const other = order.items.find((item) => item.sellerId === f.sellers[1]!.id)!;
    await db.returnRequest.create({ data: {
      orderId: order.id, sellerId: own.sellerId, returnNumber: `legacy-${order.id}`,
      reason: "Legacy full-seller refund", status: "REFUNDED", refundAmount: 525,
    } });
    const response = await GET(new NextRequest("http://localhost/api/returns"));
    const eligible = (await response.json()).data.eligibleOrders.find((entry: { id: string }) => entry.id === order.id);
    expect(eligible.items).toEqual([expect.objectContaining({ id: other.id, remainingQuantity: 5 })]);
  });

  it("makes all five units eligible again when a claim is rejected", async () => {
    const order = await f.order();
    const [prior] = await createCustomerReturnRequests({ userId: f.buyer.id, orderId: order.id, reason: "Damaged", selections: [{ orderItemId: order.items[0]!.id, quantity: 5 }] });
    await db.returnRequest.update({ where: { id: prior!.id }, data: { status: "REJECTED" } });
    const response = await GET(new NextRequest("http://localhost/api/returns"));
    const eligible = (await response.json()).data.eligibleOrders.find((entry: { id: string }) => entry.id === order.id);
    expect(eligible.items[0].remainingQuantity).toBe(5);
  });

  it("lists the delivered lines of an order another seller has not delivered", async () => {
    const order = await f.order({ lines: [{}, { seller: 1, status: "SHIPPED" }] });
    const cancelled = await f.order();
    await db.order.update({ where: { id: order.id }, data: { status: "SHIPPED" } });
    await db.order.update({ where: { id: cancelled.id }, data: { status: "CANCELLED" } });
    const response = await GET(new NextRequest("http://localhost/api/returns"));
    const { eligibleOrders } = (await response.json()).data as { eligibleOrders: Array<{ id: string; items: Array<{ id: string }> }> };
    const delivered = order.items.find((item) => item.status === "DELIVERED")!;
    expect(eligibleOrders.find((entry) => entry.id === order.id)?.items.map((item) => item.id)).toEqual([delivered.id]);
    expect(eligibleOrders.map((entry) => entry.id)).not.toContain(cancelled.id);
  });
});
