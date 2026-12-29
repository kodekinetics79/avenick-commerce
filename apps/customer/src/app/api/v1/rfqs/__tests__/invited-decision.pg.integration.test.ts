import { beforeAll, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { acceptPersonalSupplierQuote, createRFQ, db, submitSupplierQuote } from "@avenick/database";
import { integrationSuite } from "@avenick/database/testing";

const session = vi.hoisted(() => ({ auth: vi.fn() }));
vi.mock("@/lib/auth-instance", () => ({ auth: session.auth }));
vi.mock("@avenick/auth/rate-limit", async (original) => ({
  ...(await original<typeof import("@avenick/auth/rate-limit")>()),
  checkRateLimit: async () => ({ ok: true, count: 1, limit: 100, resetAt: Date.now() + 60000 }),
}));

import { GET } from "../[id]/route";
import { GET as GET_LIST } from "../route";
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
  let substituteId = "";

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
    substituteId = (await db.product.create({ data: { sellerId: sellers[0]!.id, categoryId: category.id, sku: `${stamp}-sub`, slug: `${stamp}-sub`, nameEn: "Gasket (substitute)", nameAr: "حشية", status: "ACTIVE", isPubliclyDiscoverable: true, isB2BEnabled: true } })).id;
    session.auth.mockResolvedValue({ user: { id: buyerId }, authAt: Math.floor(Date.now() / 1000) });
  });

  // As the app creates it: product lines only, the server derives who is invited.
  const request = (...from: number[]) =>
    createRFQ({ buyerId, items: from.map((index) => ({ nameEn: "Valve", quantity: 2, productId: sellers[index]!.productId })) });

  async function quote(rfq: Awaited<ReturnType<typeof request>>, index: number, unitPrice: number, key: string,
    terms: { productId?: string; notes?: string; leadTimeDays?: number; freightAmount?: number; freightVatRate?: number } = {}) {
    const seller = sellers[index]!;
    return submitSupplierQuote({
      rfqId: rfq.id, sellerId: seller.id, actorId: seller.ownerId, submissionKey: `${stamp}-${key}`,
      items: rfq.items.map((item) => ({ rfqItemId: item.id, productId: terms.productId ?? seller.productId, unitPrice, vatRate: 5 })),
      freightAmount: terms.freightAmount ?? 0, freightVatRate: terms.freightVatRate ?? 5,
      validUntil: new Date(Date.now() + 86_400_000), leadTimeDays: terms.leadTimeDays ?? 3, paymentTermsDays: 0, notes: terms.notes,
    });
  }

  const url = (id: string, tail = "") => `https://customer.test/api/v1/rfqs/${id}${tail}`;
  async function read(id: string) {
    const response = await GET(new NextRequest(url(id)), { params: Promise.resolve({ id }) });
    return (await response.json()).data;
  }
  async function listed(id: string) {
    const response = await GET_LIST(new NextRequest("https://customer.test/api/v1/rfqs"));
    return (await response.json()).data.find((row: { id: string }) => row.id === id);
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

  it("names the supplier on the list card once quoted and after accepting", async () => {
    const rfq = await request(0);
    expect((await listed(rfq.id)).seller).toBeNull();
    await quote(rfq, 0, 10, "list");
    expect(await listed(rfq.id)).toMatchObject({ status: "QUOTED", totalQuoted: 21, seller: { businessNameEn: sellers[0]!.name } });
    expect((await decide(rfq.id, "ACCEPTED", 1)).status).toBe(200);
    expect(await listed(rfq.id)).toMatchObject({ status: "ACCEPTED", seller: { businessNameEn: sellers[0]!.name } });
  });

  it("names no supplier while two quotes are live, then the one accepted", async () => {
    const rfq = await request(0, 1);
    await quote(rfq, 0, 10, "list-two-a");
    const second = await quote(rfq, 1, 10, "list-two-b");
    expect((await listed(rfq.id)).seller).toBeNull();
    await acceptPersonalSupplierQuote({ rfqId: rfq.id, quoteId: second.id, buyerId, expectedFingerprint: second.commercialFingerprint });
    expect((await listed(rfq.id)).seller).toMatchObject({ businessNameEn: sellers[1]!.name });
  });

  // The app has no VAT or freight fields, so the line note is where the buyer reads what makes up the total.
  it("shows subtotal, VAT and freight with its VAT before the buyer accepts", async () => {
    const rfq = await request(0);
    await quote(rfq, 0, 10, "breakdown", { freightAmount: 50 });
    const seen = await read(rfq.id);
    expect(seen.totalQuoted).toBe(73.5);
    for (const part of ["Quote subtotal: AED 20.00", "VAT: AED 1.00", "Freight: AED 50.00 + AED 2.50 VAT"]) {
      expect(seen.items[0].notes).toContain(part);
    }
    expect((await decide(rfq.id, "ACCEPTED", 1)).status).toBe(200);
  });

  it("refuses a decision on a price the supplier has since revised", async () => {
    const rfq = await request(0);
    await quote(rfq, 0, 10, "stale-1");
    const revised = await quote(rfq, 0, 12, "stale-2");
    const response = await decide(rfq.id, "ACCEPTED", 1);
    expect(response.status).toBe(409);
    expect(response.body.error.message).toBe("Quote changed since it was viewed; review the latest quote before deciding");
    expect((await db.rFQQuote.findUnique({ where: { id: revised.id } }))!.status).toBe("SUBMITTED");
    // Price alone moved, and the app shows the new total, so the second tap is honoured.
    expect((await decide(rfq.id, "ACCEPTED", 2)).status).toBe(200);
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

  const PORTAL = "This quote has details the app cannot show. Open it in the buyer portal to review and accept it.";

  it("shows a substitute by its own name, with the terms, before it can be accepted", async () => {
    const rfq = await request(0);
    await quote(rfq, 0, 10, "substitute", { productId: substituteId, notes: "Ex works only" });
    const seen = await read(rfq.id);
    expect(seen.items[0].nameEn).toBe("Gasket (substitute)");
    for (const part of [`SKU ${stamp}-sub`, "You asked for: Valve", "Lead time: 3 days", "Payment terms: 0 days", "Valid until: ", "Supplier note: Ex works only"]) {
      expect(seen.items[0].notes).toContain(part);
    }
    expect((await decide(rfq.id, "ACCEPTED", 1)).status).toBe(200);
  });

  it("refuses to accept a quote whose terms do not fit where the app shows them, but lets it be declined", async () => {
    const rfq = await request(0);
    const submitted = await quote(rfq, 0, 10, "long-note", { notes: "x".repeat(600) });
    const refused = await decide(rfq.id, "ACCEPTED", 1);
    expect([refused.status, refused.body.error?.message]).toEqual([409, PORTAL]);
    expect((await db.rFQQuote.findUnique({ where: { id: submitted.id } }))!.status).toBe("SUBMITTED");
    expect((await read(rfq.id)).status).toBe("QUOTED");
    expect((await decide(rfq.id, "REJECTED", 1)).status).toBe(200);
  });

  // Fits the app's 500 characters without the subtotal, VAT and freight lines, not with them.
  const MIDDLING = "x".repeat(340);

  it("keeps the SKU and terms on an accepted quote whose note has no room for the breakdown", async () => {
    const rfq = await request(0);
    const submitted = await quote(rfq, 0, 10, "middling-accepted", { notes: MIDDLING });
    // While the app could still accept it, it stays portal-only.
    expect((await read(rfq.id)).items[0].notes).toBeNull();
    const refused = await decide(rfq.id, "ACCEPTED", 1);
    expect([refused.status, refused.body.error?.message]).toEqual([409, PORTAL]);

    await acceptPersonalSupplierQuote({ rfqId: rfq.id, quoteId: submitted.id, buyerId, expectedFingerprint: submitted.commercialFingerprint });
    const { notes } = (await read(rfq.id)).items[0];
    for (const part of [`SKU ${sellers[0]!.name}`, "Lead time: 3 days", "Payment terms: 0 days", "Valid until: ", `Supplier note: ${MIDDLING}`]) {
      expect(notes).toContain(part);
    }
  });

  it("keeps them on an expired quote too", async () => {
    const rfq = await request(0);
    await quote(rfq, 0, 10, "middling-expired", { notes: MIDDLING });
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 2 * 86_400_000 });
    try {
      expect((await read(rfq.id)).items[0].notes).toContain(`SKU ${sellers[0]!.name}`);
    } finally {
      vi.useRealTimers();
    }
  });

  // After a conflict the app offers Accept again while the lines on screen are still the old ones.
  it.each([
    ["the goods", () => ({ productId: substituteId }), 12],
    ["the lead time at the same total", () => ({ leadTimeDays: 30 }), 10],
  ])("sends the buyer to the portal when a revision changed %s", async (label, terms, price) => {
    const rfq = await request(0);
    await quote(rfq, 0, 10, `${label}-1`);
    const revised = await quote(rfq, 0, price, `${label}-2`, terms());
    const response = await decide(rfq.id, "ACCEPTED", 2);
    expect([response.status, response.body.error?.message]).toEqual([409, PORTAL]);
    expect((await db.rFQQuote.findUnique({ where: { id: revised.id } }))!.status).toBe("SUBMITTED");
  });

  // Same total, so nothing on the stale screen would show that the breakdown moved.
  it("sends the buyer to the portal when a revision moved VAT into freight at the same total", async () => {
    const rfq = await request(0);
    await quote(rfq, 0, 10, "split-1", { freightAmount: 50 });
    await quote(rfq, 0, 10, "split-2", { freightAmount: 52.5, freightVatRate: 0 });
    const response = await decide(rfq.id, "ACCEPTED", 2);
    expect([response.status, response.body.error?.message]).toEqual([409, PORTAL]);
  });

  it("does not report success when another supplier's quote was accepted instead", async () => {
    const rfq = await request(0, 1);
    const quotes = [];
    for (const index of [0, 1]) {
      const seller = sellers[index]!;
      quotes.push(await submitSupplierQuote({
        rfqId: rfq.id, sellerId: seller.id, actorId: seller.ownerId, submissionKey: `${stamp}-other-${index}`,
        items: rfq.items.map((item) => ({ rfqItemId: item.id, productId: seller.productId, unitPrice: 10, vatRate: 5 })),
        freightAmount: 0, freightVatRate: 5, validUntil: new Date(Date.now() + 86_400_000), leadTimeDays: 3, paymentTermsDays: 0,
      }));
    }
    await acceptPersonalSupplierQuote({ rfqId: rfq.id, quoteId: quotes[1]!.id, buyerId, expectedFingerprint: quotes[1]!.commercialFingerprint });
    const response = await decide(rfq.id, "ACCEPTED", 2);
    expect([response.status, response.body.error?.message]).toEqual([409, "Another supplier quote has already been accepted"]);
  });
});
