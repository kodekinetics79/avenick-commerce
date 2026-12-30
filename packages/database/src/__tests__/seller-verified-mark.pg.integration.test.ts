import { beforeAll, describe, expect, it } from "vitest";
import {
  db, getBuyerRFQDealLedger, getProductBySlug, getRFQForBuyer, getSupplierPerformance,
  loadSellerPerformanceSignals,
} from "../index";
import { integrationSuite } from "../testing/integration-db";

const run = integrationSuite();
const stamp = `verified-mark-${Date.now()}`;
const day = 86_400_000;

async function user(tag: string, role: "ADMIN" | "SELLER_OWNER" | "COMPANY_BUYER") {
  return db.user.create({ data: { email: `${stamp}-${tag}@example.test`, firstName: "Mark", lastName: tag, role, status: "ACTIVE" } });
}

/** A live seller with one listing, three quoted requests from one buyer, and an approved licence with no expiry. */
async function sellerWithUndatedLicence(tag: string, adminId: string, withRegistration: boolean) {
  const owner = await user(`${tag}-owner`, "SELLER_OWNER");
  const seller = await db.sellerProfile.create({ data: { userId: owner.id, businessNameEn: `${stamp}-${tag}`, crNumber: `${stamp}-${tag}`, type: "DISTRIBUTOR", country: "AE", city: "Dubai", status: "ACTIVE" } });
  const document = (type: "TRADE_LICENSE" | "COMMERCIAL_REGISTRATION", reviewedAt: Date) =>
    db.sellerDocument.create({ data: { sellerId: seller.id, type, status: "APPROVED", fileName: `${type}.pdf`, fileUrl: `private/sellers/${seller.id}/documents/x-0123456789ab.pdf`, reviewedBy: adminId, reviewedAt } });
  if (withRegistration) await document("COMMERCIAL_REGISTRATION", new Date(Date.now() - 10 * day));
  // Reviewed last, so it is the row a newest-first filter picks.
  await document("TRADE_LICENSE", new Date(Date.now() - day));

  const category = await db.category.create({ data: { nameEn: `${stamp}-${tag}`, nameAr: "فئة", slug: `${stamp}-${tag}` } });
  const product = await db.product.create({ data: { sellerId: seller.id, categoryId: category.id, sku: `${stamp}-${tag}`, slug: `${stamp}-${tag}`, nameEn: "Part", nameAr: "قطعة", status: "ACTIVE", isB2BEnabled: true, isPubliclyDiscoverable: true } });

  const buyer = await user(`${tag}-buyer`, "COMPANY_BUYER");
  const company = await db.company.create({ data: { nameEn: `${stamp}-${tag}`, industry: "OTHER", size: "SMALL", country: "AE", city: "Dubai", status: "ACTIVE", members: { create: { userId: buyer.id, role: "COMPANY_BUYER", isActive: true } } } });
  const rfqIds: string[] = [];
  for (const n of [1, 2, 3]) {
    const rfq = await db.rFQRequest.create({ data: { rfqNumber: `${stamp}-${tag}-${n}`, buyerId: buyer.id, companyId: company.id, sellerId: seller.id, status: "SUBMITTED", currency: "AED" } });
    const invitation = await db.rFQSupplierInvitation.create({ data: { rfqId: rfq.id, sellerId: seller.id, invitedById: buyer.id } });
    await db.rFQQuote.create({ data: {
      invitationId: invitation.id, rfqId: rfq.id, sellerId: seller.id, revision: 1, status: "SUBMITTED", currency: "AED",
      subtotal: 100, vatAmount: 5, total: 105, validUntil: new Date(Date.now() + 30 * day), leadTimeDays: 3, paymentTermsDays: 30,
      commercialFingerprint: "f".repeat(64), submissionKey: `${stamp}-${tag}-${n}`, requestFingerprint: "r".repeat(64),
      submittedById: owner.id, submittedAt: new Date(),
    } });
    rfqIds.push(rfq.id);
  }
  return { seller, product, buyer, company, rfqId: rfqIds[0]! };
}

async function marks(f: Awaited<ReturnType<typeof sellerWithUndatedLicence>>) {
  const product = await getProductBySlug(f.product.slug);
  const rfq = await getRFQForBuyer({ rfqId: f.rfqId, buyerId: f.buyer.id, companyId: f.company.id });
  const ledger = await getBuyerRFQDealLedger({ rfqId: f.rfqId, actorId: f.buyer.id, companyId: f.company.id });
  return {
    listed: product !== null,
    productPage: product?.seller.verification?.type ?? null,
    request: rfq?.seller?.verification?.type ?? null,
    ledger: ledger?.quotes[0]?.seller.verification?.type ?? null,
  };
}

run("an approved licence with no expiry date does not back the Verified mark", () => {
  let adminId = "";
  beforeAll(async () => { adminId = (await user("admin", "ADMIN")).id; });

  it("falls back to another reviewed document on every buyer read", async () => {
    const f = await sellerWithUndatedLicence("fallback", adminId, true);
    await expect(marks(f)).resolves.toEqual({
      listed: true, productPage: "COMMERCIAL_REGISTRATION", request: "COMMERCIAL_REGISTRATION", ledger: "COMMERCIAL_REGISTRATION",
    });
  });

  it("shows no mark, and keeps the seller listed, when the licence is the only reviewed document", async () => {
    const f = await sellerWithUndatedLicence("alone", adminId, false);
    await expect(marks(f)).resolves.toEqual({ listed: true, productPage: null, request: null, ledger: null });
  });

  it("does not count towards the compliance share of either performance score", async () => {
    const f = await sellerWithUndatedLicence("score", adminId, true);
    const signals = await loadSellerPerformanceSignals(f.seller.id);
    expect(signals.compliance).toEqual({ good: 1, total: 2 });
    // Listing 1/1 and compliance 1/2 are the only two components with data.
    const own = (await getSupplierPerformance()).find((row) => row.id === f.seller.id);
    const { listing, compliance } = (await import("../services/seller-settings")).PERFORMANCE_COMPONENT_WEIGHTS;
    expect(own?.score).toBe(Math.round(((listing + compliance / 2) / (listing + compliance)) * 100));
  });
});
