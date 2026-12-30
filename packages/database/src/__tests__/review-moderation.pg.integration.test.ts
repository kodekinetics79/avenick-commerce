import { afterAll, beforeAll, expect, it } from "vitest";
import { db } from "../index";
import { integrationSuite } from "../testing/integration-db";
import { attachProductRatings, getProductBySlug, PUBLIC_PRODUCT_REVIEW_WHERE } from "../services/products";
import { getSupplierPerformance } from "../services/analytics";
import { eraseUserData } from "../services/data-rights";
import {
  createProductReview,
  hideProductReview,
  listReviewsForModeration,
  restoreProductReview,
  ProductReviewError,
} from "../services/product-reviews";

const run = integrationSuite();
const stamp = `moderate-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
const userIds: string[] = [];
let sellerId = "";
let categoryId = "";
let adminId = "";
let buyerId = "";
let product = { id: "", slug: "" };
let badReviewId = "";
let goodReviewId = "";

async function user(label: string, role: "SUPER_ADMIN" | "SELLER_OWNER" | "CONSUMER") {
  const row = await db.user.create({
    data: { email: `${label}-${stamp}@example.test`, firstName: "Mod", lastName: label, role, status: "ACTIVE" },
  });
  userIds.push(row.id);
  return row.id;
}

async function codeOf(promise: Promise<unknown>) {
  const error = await promise.then(() => null, (thrown: unknown) => thrown);
  expect(error).toBeInstanceOf(ProductReviewError);
  return (error as ProductReviewError).code;
}

async function publicView() {
  const [row] = await attachProductRatings([{ id: product.id }]);
  const detail = await getProductBySlug(product.slug);
  return {
    tile: row!.rating,
    listed: detail!.reviews.map((r) => r.id).sort(),
    total: detail!.reviewTotal,
    seller: detail!.seller.reviewSummary,
  };
}

run("review moderation", () => {
  beforeAll(async () => {
    adminId = await user("admin", "SUPER_ADMIN");
    const ownerId = await user("owner", "SELLER_OWNER");
    buyerId = await user("buyer", "CONSUMER");
    const other = await user("other", "CONSUMER");
    sellerId = (await db.sellerProfile.create({
      data: { userId: ownerId, businessNameEn: stamp, crNumber: stamp, type: "DISTRIBUTOR", country: "AE", city: "Dubai", status: "ACTIVE" },
    })).id;
    categoryId = (await db.category.create({ data: { nameEn: stamp, nameAr: stamp, slug: stamp } })).id;
    product = await db.product.create({
      data: { sellerId, categoryId, sku: stamp, slug: stamp, nameEn: stamp, nameAr: stamp, status: "ACTIVE" },
      select: { id: true, slug: true },
    });
    badReviewId = (await db.productReview.create({ data: { productId: product.id, userId: buyerId, rating: 1, title: "Abuse", body: "Abusive text" } })).id;
    goodReviewId = (await db.productReview.create({ data: { productId: product.id, userId: other, rating: 5, title: "Good", body: "Works well" } })).id;
    await db.order.create({
      data: {
        orderNumber: stamp, userId: buyerId, type: "B2C", status: "DELIVERED", paymentStatus: "PAID", currency: "AED",
        subtotal: 100, vatAmount: 5, total: 105, shippingAddress: { line1: "Test" },
        items: { create: [{ productId: product.id, sellerId, sku: stamp, nameEn: stamp, nameAr: stamp, quantity: 1, unitPrice: 100, vatAmount: 5, total: 105, status: "DELIVERED" }] },
      },
    });
  });

  afterAll(async () => {
    await db.auditLog.deleteMany({ where: { OR: [{ sellerId }, { actorId: { in: userIds } }] } });
    await db.order.deleteMany({ where: { orderNumber: stamp } });
    await db.product.deleteMany({ where: { sellerId } });
    await db.category.deleteMany({ where: { id: categoryId } });
    await db.sellerProfile.deleteMany({ where: { id: sellerId } });
    await db.user.deleteMany({ where: { id: { in: userIds } } });
  });

  it("lets only an admin hide a review, and only with a reason", async () => {
    await expect(hideProductReview({ reviewId: badReviewId, actorId: buyerId, reason: "Abusive" })).rejects.toThrow(/admin authority/);
    expect(await codeOf(hideProductReview({ reviewId: badReviewId, actorId: adminId, reason: "  " }))).toBe("INVALID_INPUT");
    expect((await db.productReview.findUniqueOrThrow({ where: { id: badReviewId } })).hiddenAt).toBeNull();
  });

  it("removes a hidden review from every public list, rating and count", async () => {
    expect((await publicView()).tile).toEqual({ average: 3, count: 2 });

    await hideProductReview({ reviewId: badReviewId, actorId: adminId, reason: "Abusive language" });

    expect(await publicView()).toEqual({
      tile: { average: 5, count: 1 },
      listed: [goodReviewId],
      total: 1,
      seller: { averageRating: 5, reviewCount: 1 },
    });
    expect(await db.productReview.count({ where: { productId: product.id, ...PUBLIC_PRODUCT_REVIEW_WHERE } })).toBe(1);
    const ranked = (await getSupplierPerformance()).find((s) => s.id === sellerId);
    expect(ranked?.rating).toBe(5);

    // Its author cannot replace it with a fresh one.
    expect(await codeOf(createProductReview({ productId: product.id, userId: buyerId, rating: 1 }))).toBe("ALREADY_REVIEWED");
    // A second decision on a stale screen is reported, not repeated.
    expect(await codeOf(hideProductReview({ reviewId: badReviewId, actorId: adminId, reason: "Again" }))).toBe("STATE_CHANGED");

    const hidden = await listReviewsForModeration({ actorId: adminId, visibility: "hidden", query: stamp });
    expect(hidden.rows).toMatchObject([{ id: badReviewId, hiddenReason: "Abusive language" }]);
    const visible = await listReviewsForModeration({ actorId: adminId, visibility: "visible", query: stamp });
    expect(visible.rows.map((r) => r.id)).toEqual([goodReviewId]);
    expect((await listReviewsForModeration({ actorId: adminId, query: stamp, rating: 1 })).total).toBe(1);
    await expect(listReviewsForModeration({ actorId: buyerId })).rejects.toThrow(/admin authority/);
  });

  it("restores a review and records both decisions", async () => {
    await restoreProductReview({ reviewId: badReviewId, actorId: adminId });

    expect((await publicView()).tile).toEqual({ average: 3, count: 2 });
    expect(await codeOf(restoreProductReview({ reviewId: badReviewId, actorId: adminId }))).toBe("STATE_CHANGED");
    const audit = await db.auditLog.findMany({ where: { entityType: "ProductReview", entityId: badReviewId }, orderBy: { createdAt: "asc" } });
    expect(audit.map((a) => [a.action, (a.after as { hidden: boolean }).hidden])).toEqual([["STATUS_CHANGE", true], ["STATUS_CHANGE", false]]);
    expect(audit[0]).toMatchObject({ actorId: adminId, sellerId, after: { reason: "Abusive language" } });
  });

  it("keeps a hidden review hidden and unmarked when its author is erased", async () => {
    await hideProductReview({ reviewId: badReviewId, actorId: adminId, reason: "Abusive language" });
    await eraseUserData(buyerId, adminId);
    const row = await db.productReview.findUniqueOrThrow({ where: { id: badReviewId } });
    expect([row.title, row.body, row.hiddenAt instanceof Date]).toEqual([null, null, true]);
  });
});
