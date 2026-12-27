import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  transaction: vi.fn(),
  executeRaw: vi.fn(),
  orderFindUnique: vi.fn(),
  orderFindFirst: vi.fn(),
  returnCreate: vi.fn(),
  auditCreate: vi.fn(),
  requireCurrentCompanyActor: vi.fn(),
  lockUserCommerceRows: vi.fn(),
  userFindUnique: vi.fn(),
}));

const tx = {
  $executeRaw: mocks.executeRaw,
  order: { findUnique: mocks.orderFindUnique, findFirst: mocks.orderFindFirst },
  returnRequest: { create: mocks.returnCreate },
  auditLog: { create: mocks.auditCreate },
  companyMember: { findFirst: vi.fn() },
  user: { findUnique: mocks.userFindUnique },
};

vi.mock("../client", () => ({
  db: { $transaction: mocks.transaction },
}));
vi.mock("../services/checkout-invariants", () => ({
  requireCurrentCompanyActor: mocks.requireCurrentCompanyActor,
  lockUserCommerceRows: mocks.lockUserCommerceRows,
}));

import { createCustomerReturnRequests } from "../services/customer-returns";

describe("customer return ownership", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.transaction.mockImplementation(async (work: (client: typeof tx) => unknown) => work(tx));
    mocks.executeRaw.mockResolvedValue(1);
    mocks.auditCreate.mockResolvedValue({});
    mocks.userFindUnique.mockResolvedValue({ status: "ACTIVE", deletedAt: null });
  });

  it("preserves an owning buyer's B2C return", async () => {
    mocks.orderFindUnique.mockResolvedValue({
      id: "order-b2c",
      userId: "buyer-1",
      type: "B2C",
      companyId: null,
    });
    mocks.orderFindFirst.mockResolvedValue({
      id: "order-b2c",
      status: "DELIVERED",
      items: [{ id: "item-1", sellerId: "seller-1", quantity: 2, total: 210, vatAmount: 10, status: "DELIVERED" }],
      returnRequests: [],
    });
    mocks.returnCreate.mockResolvedValue({
      id: "return-1",
      status: "REQUESTED",
      sellerId: "seller-1",
    });

    await expect(createCustomerReturnRequests({
      userId: "buyer-1",
      orderId: "order-b2c",
      reason: "Damaged",
      selections: [{ orderItemId: "item-1", quantity: 1 }],
    })).resolves.toHaveLength(1);

    expect(mocks.requireCurrentCompanyActor).not.toHaveBeenCalled();
    expect(mocks.orderFindFirst.mock.calls[0]![0].where).toEqual({
      id: "order-b2c",
      type: "B2C",
      companyId: null,
      userId: "buyer-1",
    });
  });

  it("denies a B2B return when current company membership is revoked", async () => {
    mocks.orderFindUnique.mockResolvedValue({
      id: "order-b2b",
      userId: "placing-member",
      type: "B2B",
      companyId: "company-1",
    });
    mocks.requireCurrentCompanyActor.mockRejectedValue(
      new Error("An active current company membership is required"),
    );

    await expect(createCustomerReturnRequests({
      userId: "revoked-member",
      orderId: "order-b2b",
      reason: "Damaged",
      selections: [{ orderItemId: "item-1", quantity: 1 }],
    })).rejects.toThrow("RETURN_COMPANY_MEMBERSHIP_REQUIRED");

    expect(mocks.requireCurrentCompanyActor).toHaveBeenCalledWith(
      tx,
      { companyId: "company-1", actorId: "revoked-member" },
    );
    expect(mocks.orderFindFirst).not.toHaveBeenCalled();
    expect(mocks.returnCreate).not.toHaveBeenCalled();
  });

  it("allows another current member to return a company-owned order", async () => {
    mocks.orderFindUnique.mockResolvedValue({
      id: "order-b2b",
      userId: "placing-member",
      type: "B2B",
      companyId: "company-1",
    });
    mocks.requireCurrentCompanyActor.mockResolvedValue({
      userId: "member-2",
      companyId: "company-1",
      role: "COMPANY_BUYER",
    });
    mocks.orderFindFirst.mockResolvedValue({
      id: "order-b2b",
      status: "DELIVERED",
      items: [{ id: "item-1", sellerId: "seller-1", quantity: 1, total: 105, vatAmount: 5, status: "DELIVERED" }],
      returnRequests: [],
    });
    mocks.returnCreate.mockResolvedValue({
      id: "return-1",
      status: "REQUESTED",
      sellerId: "seller-1",
    });

    await expect(createCustomerReturnRequests({
      userId: "member-2",
      orderId: "order-b2b",
      reason: "Damaged",
      selections: [{ orderItemId: "item-1", quantity: 1 }],
    })).resolves.toHaveLength(1);

    expect(mocks.orderFindFirst.mock.calls[0]![0].where).toEqual({
      id: "order-b2b",
      type: "B2B",
      companyId: "company-1",
    });
  });
});
