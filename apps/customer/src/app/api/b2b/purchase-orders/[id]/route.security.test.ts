import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  place: vi.fn(),
  transition: vi.fn(),
  find: vi.fn(),
  logError: vi.fn(),
  countApprovers: vi.fn(),
}));
vi.mock("@/lib/b2b-server", () => ({
  getServerB2BContext: async () => ({ companyId: "company", userId: "admin", member: { role: "COMPANY_ADMIN", spendLimit: null } }),
  B2B_APPROVER_ROLES: ["COMPANY_ADMIN", "COMPANY_APPROVER"],
}));
vi.mock("@avenick/observability", () => ({ log: { error: mocks.logError, info: vi.fn(), warn: vi.fn() } }));
vi.mock("@avenick/database", () => ({
  db: {
    purchaseOrder: { findUnique: mocks.find },
    approvalPolicy: { findFirst: async () => null },
    companyMember: { count: mocks.countApprovers },
  },
  placeGovernedPurchaseOrder: mocks.place,
  transitionGovernedPurchaseOrder: mocks.transition,
}));

import { PATCH } from "./route";

const patch = (action: string) =>
  PATCH(
    new Request("https://customer.test/api/b2b/purchase-orders/po1", { method: "PATCH", body: JSON.stringify({ action }) }),
    { params: Promise.resolve({ id: "po1" }) },
  );

beforeEach(() => {
  vi.clearAllMocks();
  mocks.countApprovers.mockResolvedValue(0);
});

describe.each([
  ["order", "APPROVED", mocks.place, "Unable to place purchase order"],
  ["approve", "PENDING_APPROVAL", mocks.transition, "Unable to transition purchase order"],
] as const)("%s error exposure", (action, status, service, generic) => {
  beforeEach(() => {
    mocks.find.mockResolvedValue({ id: "po1", companyId: "company", requesterId: "buyer", status, total: 10, currency: "SAR", items: [] });
  });

  it("hides and logs an internal error", async () => {
    service.mockRejectedValue(new Error("Invalid `db.purchaseOrder.update()` invocation at db.internal:5432"));
    const response = await patch(action);
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ success: false, error: generic });
    expect(mocks.logError).toHaveBeenCalled();
  });

  it.each([
    "Purchase order changed concurrently; reload and retry",
    "Approval requires COMPANY_ADMIN",
    "Commercial terms changed for SKU-1; the purchase order has been returned for approval",
    "Delivery site must be selected before placement is claimed",
    'Insufficient stock for "Cable" (0 available, 1 requested)',
  ])("passes a known business refusal through: %s", async (message) => {
    service.mockRejectedValue(new Error(message));
    const response = await patch(action);
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ success: false, error: message });
  });
});

it("does not count a suspended or deleted approver as a second checker", async () => {
  mocks.find.mockResolvedValue({ id: "po1", companyId: "company", requesterId: "admin", status: "PENDING_APPROVAL", total: 10, currency: "SAR", items: [] });
  mocks.transition.mockResolvedValue({ id: "po1", status: "APPROVED" });
  // The company's only other approver is suspended: a count that asks for live
  // accounts finds nobody, one that only looks at memberships finds them.
  mocks.countApprovers.mockImplementation(async ({ where }) =>
    where.user?.status === "ACTIVE" && where.user?.deletedAt === null ? 0 : 1,
  );
  expect((await patch("approve")).status).toBe(200);
  expect(mocks.transition).toHaveBeenCalled();
});
