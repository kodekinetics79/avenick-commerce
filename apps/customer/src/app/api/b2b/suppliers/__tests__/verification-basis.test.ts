import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ findMany: vi.fn() }));

vi.mock("@avenick/database", () => ({ db: { sellerProfile: { findMany: mocks.findMany } } }));
vi.mock("@/lib/b2b-server", () => ({ getServerB2BContext: async () => ({ userId: "u1", companyId: "c1" }) }));
vi.mock("@avenick/auth/rate-limit", () => ({
  checkRateLimit: async () => ({ ok: true }),
  RATE_LIMITS: { companySupplierSearch: {} },
}));

import { GET } from "../route";

describe("supplier search verification basis", () => {
  it("does not let an undated trade licence back the supplier's mark", async () => {
    mocks.findMany.mockResolvedValue([]);
    await GET(new Request("http://localhost/api/b2b/suppliers?q=gulf"));
    const { where } = mocks.findMany.mock.calls[0]![0].select.documents;
    expect(where.OR).toContainEqual({ expiryDate: null, type: { notIn: ["TRADE_LICENSE"] } });
    expect(where.OR).not.toContainEqual({ expiryDate: null });
  });
});
