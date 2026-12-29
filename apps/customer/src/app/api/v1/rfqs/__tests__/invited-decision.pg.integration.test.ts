import { beforeAll, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { createRFQ, db, submitSupplierQuote } from "@avenick/database";
import { integrationSuite } from "@avenick/database/testing";

const session = vi.hoisted(() => ({ auth: vi.fn() }));
vi.mock("@/lib/auth-instance", () => ({ auth: session.auth }));
vi.mock("@avenick/auth/rate-limit", async (original) => ({
  ...(await original<typeof import("@avenick/auth/rate-limit")>()),
  checkRateLimit: async () => ({ ok: true, count: 1, limit: 100, resetAt: Date.now() + 60000 }),
}));

import { GET } from "../[id]/route";
import { POST } from "../[id]/decision/route";

/**
 * The shipped app sends only { decision, expectedQuoteVersion } and reads status,
 * seller, totalQuoted and the lines' unitQuoted. An invited request must work
 * with exactly that.
 */
const run = integrationSuite();
const stamp = `invited-decision-${Date.now()}`;

run("personal invited RFQ decided without a quote id", () => {
  let buyerId = "";
  const sellers: Array<{ id: string; ownerId: string; productId: string; name: string }> = [];

  beforeAll(async () => {
    const mk = (tag: string, role: "CONSUMER" | "SELLER_OWNER") =>
      db.user.create({ data: { email: `${stamp}-${tag}@example.test`, firstName: "Invited", lastName: tag, role, status: "ACTIVE" } });
    buyerId = (await mk("buyer", "CONSUMER")).id;
    const category = await db.category.create({ data: { nameEn: stamp, nameAr: stamp, slug: stamp, isActive: true } });
    for (const tag of ["a", "b"]) {
      const owner = await mk(tag, "SELLER_OWNER");
      const name = `${stamp}-${tag}`;
      const seller = await db.sellerProfile.create({ data: { userId: owner.id, businessNameEn: name, crNumber: name, type: "DISTRIBUTOR", country: "AE", city: "Dubai", status: "ACTIVE" } });
      const product = await db.product.create({ data: { sellerId: seller.id, categoryId: category.id, sku: name, slug: name, nameEn: "Valve", nameAr: "صمام", status: "ACTIVE", isPubliclyDiscoverable: true, isB2BEnabled: true } });
      sellers.push({ id: seller.id, ownerId: owner.id, productId: product.id, name });
    }
    session.auth.mockResolvedValue({ user: { id: buyerId }, authAt: Math.floor(Date.now() / 1000) });
  });

  // As the app creates it: product lines only, the server derives who is invited.
  const request = (...from: number[]) =>
    createRFQ({ buyerId, items: from.map((index) => ({ nameEn: "Valve", quantity: 2, productId: sellers[index]!.productId })) });

  async function quote(rfq: Awaited<ReturnType<typeof request>>, index: number, unitPrice: number, key: string) {
    const seller = sellers[index]!;
    return submitSupplierQuote({
      rfqId: rfq.id, sellerId: seller.id, actorId: seller.ownerId, submissionKey: `${stamp}-${key}`,
      items: rfq.items.map((item) => ({ rfqItemId: item.id, productId: seller.productId, unitPrice, vatRate: 5 })),
      freightAmount: 0, freightVatRate: 5, validUntil: new Date(Date.now() + 86_400_000), leadTimeDays: 3, paymentTermsDays: 0,
    });
  }

  const url = (id: string, tail = "") => `https://customer.test/api/v1/rfqs/${id}${tail}`;
  async function read(id: string) {
    const response = await GET(new NextRequest(url(id)), { params: Promise.resolve({ id }) });
    return (await response.json()).data;
  }
  async function decide(id: string, decision: "ACCEPTED" | "REJECTED", expectedQuoteVersion: number) {
    const response = await POST(new NextRequest(url(id, "/decision"), {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ decision, expectedQuoteVersion }),
    }), { params: Promise.resolve({ id }) });
    return { status: response.status, body: await response.json() };
  }

  it("shows who quoted and at what price, then accepts that quote once", async () => {
    const rfq = await request(0);
    const submitted = await quote(rfq, 0, 10, "accept");
    const seen = await read(rfq.id);
    expect(seen).toMatchObject({ status: "QUOTED", quoteVersion: 1, totalQuoted: 21, seller: { businessNameEn: sellers[0]!.name } });
    expect(seen.items.map((item: { unitQuoted: number }) => item.unitQuoted)).toEqual([10]);

    const accepted = await decide(rfq.id, "ACCEPTED", seen.quoteVersion);
    expect(accepted.status).toBe(200);
    expect(accepted.body.data).toMatchObject({ status: "ACCEPTED", acceptedQuoteId: submitted.id, totalQuoted: 21 });
    const retried = await decide(rfq.id, "ACCEPTED", seen.quoteVersion);
    expect([retried.status, retried.body.data?.status]).toEqual([200, "ACCEPTED"]);
    expect(await db.rFQQuote.findUnique({ where: { id: submitted.id } })).toMatchObject({ status: "ACCEPTED", acceptedById: buyerId });
    expect(await db.auditLog.count({ where: { entityType: "RFQQuote", entityId: submitted.id, action: "APPROVE" } })).toBe(1);
  });

  it("refuses a decision on a price the supplier has since revised", async () => {
    const rfq = await request(0);
    await quote(rfq, 0, 10, "stale-1");
    const revised = await quote(rfq, 0, 12, "stale-2");
    const response = await decide(rfq.id, "ACCEPTED", 1);
    expect(response.status).toBe(409);
    expect(response.body.error.message).toBe("Quote changed since it was viewed; review the latest quote before deciding");
    expect((await db.rFQQuote.findUnique({ where: { id: revised.id } }))!.status).toBe("SUBMITTED");
  });

  it("declines the request and the supplier's quote", async () => {
    const rfq = await request(0);
    const submitted = await quote(rfq, 0, 10, "decline");
    const response = await decide(rfq.id, "REJECTED", 1);
    expect(response.status).toBe(200);
    expect(response.body.data.status).toBe("REJECTED");
    expect((await db.rFQQuote.findUnique({ where: { id: submitted.id } }))!.status).toBe("REJECTED");
    expect((await db.rFQSupplierInvitation.findMany({ where: { rfqId: rfq.id } })).map((row) => row.status)).toEqual(["CLOSED"]);
    expect(await db.notification.count({ where: { userId: sellers[0]!.ownerId, titleEn: "Personal quote declined" } })).toBe(1);
  });

  it("sends the buyer to the portal when more than one supplier has quoted", async () => {
    const rfq = await request(0, 1);
    for (const index of [0, 1]) {
      const seller = sellers[index]!;
      await submitSupplierQuote({
        rfqId: rfq.id, sellerId: seller.id, actorId: seller.ownerId, submissionKey: `${stamp}-multi-${index}`,
        items: rfq.items.map((item) => ({ rfqItemId: item.id, productId: seller.productId, unitPrice: 10, vatRate: 5 })),
        freightAmount: 0, freightVatRate: 5, validUntil: new Date(Date.now() + 86_400_000), leadTimeDays: 3, paymentTermsDays: 0,
      });
    }
    for (const decision of ["ACCEPTED", "REJECTED"] as const) {
      const response = await decide(rfq.id, decision, 2);
      expect(response.status).toBe(409);
      expect(response.body.error.message).toBe("This request has quotes from more than one supplier. Open it in the buyer portal to compare them and accept one.");
    }
    expect((await db.rFQRequest.findUnique({ where: { id: rfq.id } }))!.status).toBe("QUOTED");
  });
});
