import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  b2bContext: vi.fn(),
  orderFindMany: vi.fn(),
  returnFindMany: vi.fn(),
  createReturns: vi.fn(),
  user: vi.fn(),
}));

vi.mock("@/lib/auth-instance", () => ({ auth: mocks.auth }));
vi.mock("@/lib/b2b-server", () => ({ getServerB2BContext: mocks.b2bContext }));
vi.mock("@avenick/database", () => ({
  db: {
    user: { findUnique: mocks.user },
    order: { findMany: mocks.orderFindMany },
    returnRequest: { findMany: mocks.returnFindMany },
  },
  createCustomerReturnRequests: mocks.createReturns,
}));
vi.mock("@avenick/observability", () => ({ log: { error: vi.fn() } }));

import { GET, POST } from "../route";

describe("personal return boundaries", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.auth.mockResolvedValue({ user: { id: "buyer-1" } });
    mocks.user.mockResolvedValue({ role: "CONSUMER", status: "ACTIVE", deletedAt: null, sessionsValidAfter: null });
    mocks.b2bContext.mockResolvedValue(null);
    mocks.orderFindMany.mockResolvedValue([]);
    mocks.returnFindMany.mockResolvedValue([]);
    mocks.createReturns.mockResolvedValue([]);
  });

  it("does not tell the buyer the seller's assessment of the returned goods", async () => {
    mocks.returnFindMany.mockResolvedValue([{ id: "return-1", status: "RECEIVED", resaleable: false }]);

    const body = await (await GET(new NextRequest("https://storefront.test/api/returns"))).json();

    expect(body.data.myReturns).toEqual([{ id: "return-1", status: "RECEIVED" }]);
  });

  it("lists only the person's non-company B2C orders and returns", async () => {
    const response = await GET(new NextRequest("https://storefront.test/api/returns"));

    expect(response.status).toBe(200);
    expect(mocks.orderFindMany.mock.calls[0]![0].where).toMatchObject({
      userId: "buyer-1",
      type: "B2C",
      companyId: null,
      items: { some: { status: "DELIVERED" } },
    });
    expect(mocks.returnFindMany.mock.calls[0]![0].where).toEqual({
      order: { userId: "buyer-1", type: "B2C", companyId: null },
    });
  });

  it("lists the company ledger only when the caller has a durable active membership", async () => {
    mocks.b2bContext.mockResolvedValue({
      userId: "buyer-1",
      companyId: "company-1",
      member: { role: "COMPANY_BUYER" },
      company: { nameEn: "Acme Industrial" },
    });

    const response = await GET(
      new NextRequest("https://storefront.test/api/returns?scope=company"),
    );

    expect(response.status).toBe(200);
    expect(mocks.orderFindMany.mock.calls[0]![0].where).toMatchObject({
      companyId: "company-1",
      type: "B2B",
      items: { some: { status: "DELIVERED" } },
    });
    expect(mocks.returnFindMany.mock.calls[0]![0].where).toEqual({
      order: { companyId: "company-1", type: "B2B" },
    });
  });

  it("refuses company return history after membership is revoked", async () => {
    const response = await GET(
      new NextRequest("https://storefront.test/api/returns?scope=company"),
    );

    expect(response.status).toBe(403);
    expect(mocks.orderFindMany).not.toHaveBeenCalled();
    expect(mocks.returnFindMany).not.toHaveBeenCalled();
  });

  it("preserves B2C return creation through the governed database service", async () => {
    const response = await POST(new NextRequest("https://storefront.test/api/returns", {
      method: "POST",
      body: JSON.stringify({
        orderId: "order-b2c",
        reason: "Damaged item",
        items: [{ orderItemId: "item-1", quantity: 1 }],
      }),
    }));

    expect(response.status).toBe(200);
    expect(mocks.createReturns).toHaveBeenCalledWith({
      userId: "buyer-1",
      orderId: "order-b2c",
      reason: "Damaged item",
      selections: [{ orderItemId: "item-1", quantity: 1 }],
    });
  });

  it("reports revoked company authority as forbidden", async () => {
    mocks.createReturns.mockRejectedValue(new Error("RETURN_COMPANY_MEMBERSHIP_REQUIRED"));
    const response = await POST(new NextRequest("https://storefront.test/api/returns", {
      method: "POST",
      body: JSON.stringify({
        orderId: "order-b2b",
        reason: "Damaged item",
        items: [{ orderItemId: "item-1", quantity: 1 }],
      }),
    }));

    expect(response.status).toBe(403);
  });

  it("reports revoked personal buyer authority as forbidden with a safe message", async () => {
    mocks.createReturns.mockRejectedValue(new Error("RETURN_BUYER_AUTHORITY_REQUIRED"));
    const response = await POST(new NextRequest("https://storefront.test/api/returns", {
      method: "POST",
      body: JSON.stringify({ orderId: "order-b2c", reason: "Damaged item", items: [{ orderItemId: "item-1", quantity: 1 }] }),
    }));
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ success: false, error: "An active buyer account is required for this return." });
  });
});

it("offers only delivered lines with unclaimed quantities", async () => {
  mocks.auth.mockResolvedValue({ user: { id: "buyer-1" } });
  mocks.user.mockResolvedValue({ role: "CONSUMER", status: "ACTIVE", deletedAt: null, sessionsValidAfter: null });
  mocks.orderFindMany.mockResolvedValue([{ id: "order", returnRequests: [{ sellerId: "seller-a", status: "REQUESTED", items: [{ orderItemId: "already-returning", quantity: 5 }] }], items: [
    { id: "already-returning", sellerId: "seller-a", quantity: 5, status: "DELIVERED" },
    { id: "cancelled", sellerId: "seller-b", quantity: 1, status: "CANCELLED" },
    { id: "eligible", sellerId: "seller-b", quantity: 3, status: "DELIVERED" },
  ] }]);
  mocks.returnFindMany.mockResolvedValue([]);
  const result = await GET(new NextRequest("http://localhost/api/returns"));
  expect((await result.json()).data.eligibleOrders[0].items.map((item: { id: string }) => item.id)).toEqual(["eligible"]);
});
it("rejects null selections as invalid input without a server failure", async () => {
  mocks.auth.mockResolvedValue({ user: { id: "buyer-1" } });
  mocks.user.mockResolvedValue({ role: "CONSUMER", status: "ACTIVE", deletedAt: null, sessionsValidAfter: null });
  const result = await POST(new NextRequest("http://localhost/api/returns", {
    method: "POST", body: JSON.stringify({ orderId: "order", reason: "Damaged", items: [null] }),
  }));
  expect(result.status).toBe(400);
});


it("keeps the remaining units and other lines of the same seller eligible", async () => {
  mocks.auth.mockResolvedValue({ user: { id: "buyer-1" } });
  mocks.user.mockResolvedValue({ role: "CONSUMER", status: "ACTIVE", deletedAt: null, sessionsValidAfter: null });
  mocks.orderFindMany.mockResolvedValue([{ id: "order", returnRequests: [
    { sellerId: "seller-a", status: "REFUNDED", items: [{ orderItemId: "partial", quantity: 1 }] },
    { sellerId: "seller-b", status: "REQUESTED", items: [{ orderItemId: "consumed", quantity: 2 }] },
  ], items: [
    { id: "partial", sellerId: "seller-a", quantity: 5, status: "DELIVERED" },
    { id: "untouched", sellerId: "seller-a", quantity: 3, status: "DELIVERED" },
    { id: "consumed", sellerId: "seller-b", quantity: 2, status: "DELIVERED" },
    { id: "cancelled", sellerId: "seller-c", quantity: 1, status: "CANCELLED" },
  ] }]);
  mocks.returnFindMany.mockResolvedValue([]);
  const response = await GET(new NextRequest("http://localhost/api/returns"));
  const items = (await response.json()).data.eligibleOrders[0]?.items;
  expect(items).toEqual([
    expect.objectContaining({ id: "partial", quantity: 5, remainingQuantity: 4 }),
    expect.objectContaining({ id: "untouched", quantity: 3, remainingQuantity: 3 }),
  ]);
});

it("maps a stale quantity selection to a bounded conflict", async () => {
  mocks.createReturns.mockRejectedValue(new Error("RETURN_QUANTITY_ALREADY_RETURNED"));
  const response = await POST(new NextRequest("http://localhost/api/returns", {
    method: "POST", body: JSON.stringify({ orderId: "order", reason: "Damaged", items: [{ orderItemId: "item", quantity: 1 }] }),
  }));
  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({ success: false, code: "RETURN_QUANTITY_ALREADY_RETURNED" });
});
