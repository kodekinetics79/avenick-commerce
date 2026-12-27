import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ context: vi.fn(), workspace: vi.fn(), submit: vi.fn(), list: vi.fn() }));
vi.mock("@/lib/seller-server", async () => ({ ...(await import("@/lib/seller-permissions")), getServerSellerContext: mocks.context }));
vi.mock("@avenick/database", () => ({ getSellerRfqQuoteWorkspace: mocks.workspace, submitSupplierQuote: mocks.submit, listSellerQuoteRevisions: mocks.list, listSellerRfqInvitations: mocks.list }));
import { POST } from "../[id]/quotes/route";
import { GET as detail } from "../[id]/route";
import { GET as inbox } from "../route";
const rfqId = "cm123456789012345678901234";
const params = { params: Promise.resolve({ id: rfqId }) };
const payload = { rfqId, sellerId: "forged", submissionKey: "retry-key", items: [{ rfqItemId: "cm223456789012345678901234", productId: "cm323456789012345678901234", unitPrice: 10, vatRate: 5 }], freightAmount: 0, freightVatRate: 0, validUntil: "2027-01-01T00:00:00.000Z", leadTimeDays: 7, paymentTermsDays: 30 };
const request = () => new Request(`http://localhost/api/seller/rfqs/${rfqId}/quotes`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
beforeEach(() => {
  vi.clearAllMocks();
  mocks.context.mockResolvedValue({ userId: "actor-a", user: { role: "SELLER_OWNER" }, seller: { id: "seller-a", businessNameEn: "A", tier: "BASIC" }, membership: { permissions: ["*"] } });
  mocks.workspace.mockResolvedValue({ invitation: {} });
  mocks.list.mockResolvedValue([]);
});
describe("Task 5 RFQ API boundary", () => {
  it("redacts an unexpected persistence error", async () => {
    mocks.submit.mockRejectedValue(new Error("Prisma failed at private-db.internal with secret connection"));
    const response = await POST(request(), params);
    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(JSON.stringify(await response.json())).not.toContain("private-db.internal");
  });
  it("derives quote ownership from the authenticated context", async () => {
    mocks.submit.mockResolvedValue({ id: "quote-a" });
    expect((await POST(request(), params)).status).toBe(201);
    expect(mocks.submit).toHaveBeenCalledWith(expect.objectContaining({ sellerId: "seller-a", actorId: "actor-a" }));
  });
  it("requires authentication for every RFQ handler", async () => {
    mocks.context.mockResolvedValue(null);
    expect((await inbox()).status).toBe(401);
    expect((await detail(request(), params)).status).toBe(401);
    expect((await POST(request(), params)).status).toBe(401);
    expect(mocks.workspace).not.toHaveBeenCalled();
    expect(mocks.submit).not.toHaveBeenCalled();
  });
  it("requires capabilities and makes uninvited RFQs indistinguishable from missing ones", async () => {
    mocks.context.mockResolvedValue({ user: { role: "SELLER_STAFF" }, seller: { id: "seller-a" }, membership: { permissions: [] } });
    expect((await inbox()).status).toBe(403);
    expect((await detail(request(), params)).status).toBe(403);
    expect((await POST(request(), params)).status).toBe(403);
    mocks.context.mockResolvedValue({ userId: "actor-a", user: { role: "SELLER_OWNER" }, seller: { id: "seller-a" }, membership: { permissions: ["*"] } });
    mocks.workspace.mockResolvedValue(null);
    expect((await detail(request(), params)).status).toBe(404);
    expect((await POST(request(), params)).status).toBe(404);
    expect(mocks.submit).not.toHaveBeenCalled();
  });
});
