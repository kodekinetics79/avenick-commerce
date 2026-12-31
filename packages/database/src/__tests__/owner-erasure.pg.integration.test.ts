import { afterAll, beforeAll, expect, it } from "vitest";
import { db } from "../index";
import { eraseUserData } from "../services/data-rights";
import { PUBLIC_PRODUCT_REVIEW_WHERE } from "../services/products";
import { integrationSuite } from "../testing/integration-db";

const run = integrationSuite();
const stamp = `owner-erase-${Date.now()}`;
const userIds: string[] = [];
const sellerIds: string[] = [];
let adminId = "";
let categoryId = "";

async function user(label: string, role: "SUPER_ADMIN" | "SELLER_OWNER" | "CONSUMER", email?: string) {
  const row = await db.user.create({
    data: { email: email ?? `${label}-${stamp}@example.test`, firstName: "Erase", lastName: "Test", role, status: "ACTIVE" },
  });
  userIds.push(row.id);
  return row.id;
}

async function store(label: string, status: "ACTIVE" | "REJECTED") {
  const userId = await user(`owner-${label}`, "SELLER_OWNER");
  const seller = await db.sellerProfile.create({
    data: { userId, businessNameEn: `Store ${label}`, crNumber: `CR-${stamp}-${label}`, type: "DISTRIBUTOR", country: "AE", city: "Dubai", status },
  });
  sellerIds.push(seller.id);
  return { userId, sellerId: seller.id };
}

run("erasing an account does not leave its store or demo content live", () => {
  beforeAll(async () => {
    adminId = await user("admin", "SUPER_ADMIN");
    categoryId = (await db.category.create({ data: { nameEn: stamp, nameAr: stamp, slug: stamp } })).id;
  });

  afterAll(async () => {
    await db.auditLog.deleteMany({ where: { actorId: adminId } });
    await db.product.deleteMany({ where: { sellerId: { in: sellerIds } } });
    await db.category.deleteMany({ where: { id: categoryId } });
    await db.sellerProfile.deleteMany({ where: { id: { in: sellerIds } } });
    await db.user.deleteMany({ where: { id: { in: userIds } } });
  });

  it("suspends the active store of an erased owner and records why", async () => {
    const { userId, sellerId } = await store("active", "ACTIVE");

    await eraseUserData(userId, adminId);

    expect((await db.sellerProfile.findUniqueOrThrow({ where: { id: sellerId } })).status).toBe("SUSPENDED");
    const audit = await db.auditLog.findFirstOrThrow({ where: { entityType: "SellerProfile", entityId: sellerId } });
    expect(audit).toMatchObject({
      actorId: adminId,
      sellerId,
      before: { status: "ACTIVE" },
      after: { status: "SUSPENDED", reason: "OWNER_ERASED" },
    });
  });

  it("leaves a rejected store rejected", async () => {
    const { userId, sellerId } = await store("rejected", "REJECTED");

    await eraseUserData(userId, adminId);

    expect((await db.sellerProfile.findUniqueOrThrow({ where: { id: sellerId } })).status).toBe("REJECTED");
    expect(await db.auditLog.count({ where: { entityType: "SellerProfile", entityId: sellerId } })).toBe(0);
  });

  it("does not turn a hidden demo review into a public rating", async () => {
    const { sellerId } = await store("reviews", "ACTIVE");
    const product = await db.product.create({
      data: { sellerId, categoryId, sku: stamp, slug: `${stamp}-product`, nameEn: "Pump", nameAr: "Pump", status: "ACTIVE" },
    });
    const reviewer = await user("demo", "CONSUMER", `${stamp}@demo-reviewer.avenick.test`);
    const buyer = await user("buyer", "CONSUMER");
    await db.productReview.create({ data: { productId: product.id, userId: reviewer, rating: 5, title: "Great", body: "Demo" } });
    await db.productReview.create({ data: { productId: product.id, userId: buyer, rating: 3, title: "Fine", body: "Real" } });

    await eraseUserData(reviewer, adminId);
    await eraseUserData(buyer, adminId);

    const shown = await db.productReview.findMany({ where: { productId: product.id, ...PUBLIC_PRODUCT_REVIEW_WHERE } });
    // The real buyer's rating stays in the aggregate, with the words removed.
    expect(shown.map((r) => [r.userId, r.rating, r.title, r.body])).toEqual([[buyer, 3, null, null]]);
  });

  it("removes the erased applicant's name and address from the company admin's inbox", async () => {
    const companyAdmin = await user("company-admin", "CONSUMER");
    const applicant = await user("applicant", "CONSUMER");
    const company = await db.company.create({ data: { nameEn: stamp, industry: "OTHER", size: "SMALL", country: "AE", city: "Dubai" } });
    const request = await db.companyJoinRequest.create({ data: { companyId: company.id, userId: applicant, emailDomain: "example.test" } });
    const notify = (joinRequestId: string) => db.notification.create({
      data: {
        userId: companyAdmin, type: "SYSTEM", titleEn: "A colleague has asked to join your company",
        bodyEn: `Erase Test (applicant-${stamp}@example.test) is waiting for your approval.`,
        data: { joinRequestId, companyId: company.id },
      },
    });
    const about = await notify(request.id);
    const other = await notify("somebody-else");

    try {
      await eraseUserData(applicant, adminId);

      const left = await db.notification.findMany({ where: { userId: companyAdmin }, select: { id: true } });
      expect(left.map((n) => n.id)).toEqual([other.id]);
      expect(left.map((n) => n.id)).not.toContain(about.id);
    } finally {
      await db.notification.deleteMany({ where: { userId: companyAdmin } });
      await db.companyJoinRequest.deleteMany({ where: { companyId: company.id } });
      await db.company.delete({ where: { id: company.id } });
    }
  });
});
