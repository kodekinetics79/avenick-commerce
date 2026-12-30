import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { mintAccessToken } from "@avenick/auth/access-token";
import { db } from "@avenick/database";
import { integrationSuite } from "@avenick/database/testing";
const session = vi.hoisted(() => ({ auth: vi.fn() }));
vi.mock("@/lib/auth-instance", () => ({ auth: session.auth }));
vi.mock("@avenick/auth/rate-limit", async (original) => ({
  ...(await original<typeof import("@avenick/auth/rate-limit")>()),
  checkRateLimit: async () => ({ ok: true, count: 1, limit: 100, resetAt: Date.now() + 60000 }),
}));
import { POST } from "../route";
const buyers: string[] = [];
let supplierId = "";
// A line with a product, so the request has a supplier; one with none is refused.
// No inviteSellerIds: the server invites the product's seller, and a retry must still replay.
const body = { currency: "AED", items: [{ productId: "", quantity: 2 }] };
const post = (data: unknown = body) => POST(new NextRequest("https://customer.test/api/v1/rfqs", {
  method: "POST", headers: { "content-type": "application/json", "Idempotency-Key": "shared-retry" }, body: JSON.stringify(data),
}));
integrationSuite()("personal RFQ HTTP creation idempotency", () => {
  beforeAll(async () => {
    for (let i = 0; i < 2; i++) buyers.push((await db.user.create({ data: {
      email: `rfq-post-${crypto.randomUUID()}@example.test`, firstName: "Retry", lastName: "Buyer", role: "CONSUMER", status: "ACTIVE",
    } })).id);
    const stamp = crypto.randomUUID();
    const owner = await db.user.create({ data: { email: `rfq-post-owner-${stamp}@example.test`, firstName: "Retry", lastName: "Seller", role: "SELLER_OWNER", status: "ACTIVE" } });
    const seller = await db.sellerProfile.create({ data: { userId: owner.id, businessNameEn: stamp, crNumber: stamp, type: "DISTRIBUTOR", country: "AE", city: "Dubai", status: "ACTIVE" } });
    supplierId = seller.id;
    const category = await db.category.create({ data: { nameEn: stamp, nameAr: stamp, slug: stamp, isActive: true } });
    body.items[0]!.productId = (await db.product.create({ data: { sellerId: seller.id, categoryId: category.id, sku: stamp, slug: stamp, nameEn: "Cement", nameAr: "أسمنت", status: "ACTIVE", isPubliclyDiscoverable: true, isB2BEnabled: true } })).id;
    session.auth.mockResolvedValue({ user: { id: buyers[0] }, authAt: Math.floor(Date.now() / 1000) });
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    await db.auditLog.deleteMany({ where: { actorId: { in: buyers } } });
    await db.rFQSupplierInvitation.deleteMany({ where: { rfq: { buyerId: { in: buyers } } } });
    await db.rFQRequest.deleteMany({ where: { buyerId: { in: buyers } } });
    await db.user.deleteMany({ where: { id: { in: buyers } } });
  });
  it("concurrent identical POSTs return one personal RFQ and changed intent is 409", async () => {
    const responses = await Promise.all([post(), post()]);
    expect(responses.map((r) => r.status)).toEqual([200, 200]);
    const results = await Promise.all(responses.map((r) => r.json()));
    expect(results[0].data.id).toBe(results[1].data.id);
    expect(await db.rFQRequest.count({ where: { buyerId: buyers[0] } })).toBe(1);
    const stored = await db.rFQRequest.findUniqueOrThrow({ where: { id: results[0].data.id } });
    expect(stored).toMatchObject({ companyId: null, isPersonal: true, creationKey: null, buyerCreationKey: "shared-retry" });
    expect(await db.rFQSupplierInvitation.findMany({ where: { rfqId: stored.id }, select: { sellerId: true } }))
      .toEqual([{ sellerId: supplierId }]);
    for (const change of [{ notes: "different" }, { inviteSellerIds: ["unavailable-seller"] }, { items: [{ productId: "unavailable-product", quantity: 2 }] }]) {
      const response = await post({ ...body, ...change });
      expect(response.status).toBe(409);
      expect((await response.json()).error.message).toBe("Idempotency-Key was already used for a different request");
    }
    session.auth.mockResolvedValue({ user: { id: buyers[1] }, authAt: Math.floor(Date.now() / 1000) });
    const other = await post(); expect(other.status).toBe(200);
    expect((await other.json()).data.id).not.toBe(stored.id);
  });
  it("keeps keyless authenticated legacy bearer requests compatible, but validates a supplied key", async () => {
    vi.stubEnv("NEXTAUTH_SECRET", "creation-idempotency-test-secret-only-32-chars");
    session.auth.mockResolvedValue(null);
    const token = mintAccessToken({ userId: buyers[0]!, role: "CONSUMER", language: "EN", deviceId: "test", authAtSeconds: Math.floor(Date.now() / 1000) }).token;
    const request = (key?: string) => new NextRequest("https://customer.test/api/v1/rfqs", { method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...(key === undefined ? {} : { "Idempotency-Key": key }) }, body: JSON.stringify(body),
    });
    expect((await POST(request())).status).toBe(200);
    expect((await POST(request("x".repeat(129)))).status).toBe(400);
  });
  it("refuses a free-text request no supplier would receive, and writes no row", async () => {
    session.auth.mockResolvedValue({ user: { id: buyers[0] }, authAt: Math.floor(Date.now() / 1000) });
    const before = await db.rFQRequest.count({ where: { buyerId: buyers[0] } });
    const response = await POST(new NextRequest("https://customer.test/api/v1/rfqs", { method: "POST",
      headers: { "content-type": "application/json", "Idempotency-Key": "free-text-only" },
      body: JSON.stringify({ currency: "AED", items: [{ nameEn: "Custom steel bracket", quantity: 5 }] }),
    }));
    expect(response.status).toBe(409);
    expect((await response.json()).error.message).toMatch(/^No supplier can receive this request/);
    expect(await db.rFQRequest.count({ where: { buyerId: buyers[0] } })).toBe(before);
  });
});
