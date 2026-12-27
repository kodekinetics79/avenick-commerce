import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  b2bContext: vi.fn(),
  orderFindMany: vi.fn(),
  returnFindMany: vi.fn(),
  createReturns: vi.fn(),
}));

vi.mock("@/lib/auth-instance", () => ({ auth: mocks.auth }));
vi.mock("@/lib/b2b-server", () => ({ getServerB2BContext: mocks.b2bContext }));
vi.mock("@avenick/database", () => ({
  db: {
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
    mocks.b2bContext.mockResolvedValue(null);
    mocks.orderFindMany.mockResolvedValue([]);
    mocks.returnFindMany.mockResolvedValue([]);
    mocks.createReturns.mockResolvedValue([]);
  });

  it("lists only the person's non-company B2C orders and returns", async () => {
    const response = await GET(new NextRequest("https://storefront.test/api/returns"));

    expect(response.status).toBe(200);
    expect(mocks.orderFindMany.mock.calls[0]![0].where).toMatchObject({
      userId: "buyer-1",
      type: "B2C",
      companyId: null,
      status: "DELIVERED",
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
      status: "DELIVERED",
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
