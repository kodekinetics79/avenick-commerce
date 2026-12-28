import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  user: vi.fn(),
  getServerB2BContext: vi.fn(),
  orderFindMany: vi.fn(),
  orderFindFirst: vi.fn(),
}));

vi.mock("@/lib/auth-instance", () => ({ auth: mocks.auth }));
vi.mock("@/lib/b2b-server", () => ({
  getServerB2BContext: mocks.getServerB2BContext,
}));
vi.mock("@avenick/database", () => ({
  db: {
    user: { findUnique: mocks.user },
    order: {
      findMany: mocks.orderFindMany,
      findFirst: mocks.orderFindFirst,
    },
  },
  assertGenericCheckoutHasNoPurchaseOrder: vi.fn(),
  secureCreateOrder: vi.fn(),
  finalizeInternalOrderPayment: vi.fn(),
}));
vi.mock("@avenick/database/commerce-governance", () => ({
  assertMatchingIdempotencyFingerprint: vi.fn(),
  canonicalOrderRequest: vi.fn(),
}));
vi.mock("@avenick/auth", () => ({
  checkRateLimit: vi.fn(),
  RATE_LIMITS: { order: {} },
}));
vi.mock("@avenick/observability", () => ({
  log: { error: vi.fn() },
}));

import { GET as listPersonalOrders } from "../route";
import { GET as getReadableOrder } from "../[id]/route";

describe("orders API account boundaries", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.user.mockResolvedValue({ role: "CONSUMER", status: "ACTIVE", deletedAt: null, sessionsValidAfter: null });
    mocks.auth.mockResolvedValue({ user: { id: "member-2" } });
    mocks.orderFindMany.mockResolvedValue([]);
    mocks.orderFindFirst.mockResolvedValue(null);
    mocks.getServerB2BContext.mockResolvedValue(null);
  });

  it("lists only the signed-in person's non-company B2C orders", async () => {
    const response = await listPersonalOrders(new NextRequest("https://storefront.test/api/orders"));

    expect(response.status).toBe(200);
    expect(mocks.orderFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: "member-2", type: "B2C", companyId: null },
      }),
    );
  });

  it("allows an active member to resolve another member's order through company ownership", async () => {
    mocks.getServerB2BContext.mockResolvedValue({ companyId: "company-1" });

    await getReadableOrder(
      new NextRequest("https://storefront.test/api/orders/order-1"),
      { params: Promise.resolve({ id: "order-1" }) },
    );

    expect(mocks.orderFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: "order-1",
          OR: [
            { userId: "member-2", type: "B2C", companyId: null },
            { companyId: "company-1", type: "B2B" },
          ],
        },
      }),
    );
  });

  it("does not authorize a company branch without durable membership", async () => {
    await getReadableOrder(
      new NextRequest("https://storefront.test/api/orders/order-1"),
      { params: Promise.resolve({ id: "order-1" }) },
    );

    expect(mocks.orderFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: "order-1",
          OR: [{ userId: "member-2", type: "B2C", companyId: null }],
        },
      }),
    );
  });
});
