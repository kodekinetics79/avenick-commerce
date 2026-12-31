import { describe, expect, it } from "vitest";
import {
  materialListingChanges,
  statusAfterSellerEdit,
  type ModeratedListingSnapshot,
} from "../product-review-policy";

function approvedListing(): ModeratedListingSnapshot {
  return {
    sku: "SAFE-001",
    nameEn: "Industrial connector",
    nameAr: "موصل صناعي",
    descriptionEn: "Approved English description",
    descriptionAr: "وصف عربي معتمد",
    categoryId: "category-a",
    brandId: "brand-a",
    origin: "AE",
    isB2CEnabled: true,
    isB2BEnabled: true,
    moq: 2,
    tags: ["connector", "industrial"],
    images: [
      { id: "image-a", url: "https://cdn.example.test/a.jpg", altEn: "Front view" },
      { id: "image-b", url: "https://cdn.example.test/b.jpg", altEn: "Side view" },
    ],
  };
}

describe("approved seller listing material-edit review policy", () => {
  it.each([
    ["SKU", (next: ModeratedListingSnapshot) => { next.sku = "SAFE-002"; }],
    ["English name", (next: ModeratedListingSnapshot) => { next.nameEn = "Unreviewed name"; }],
    ["Arabic name", (next: ModeratedListingSnapshot) => { next.nameAr = "اسم غير مراجع"; }],
    ["English description", (next: ModeratedListingSnapshot) => { next.descriptionEn = "Unreviewed copy"; }],
    ["Arabic description", (next: ModeratedListingSnapshot) => { next.descriptionAr = "نسخة غير مراجعة"; }],
    ["category", (next: ModeratedListingSnapshot) => { next.categoryId = "category-b"; }],
    ["brand", (next: ModeratedListingSnapshot) => { next.brandId = "brand-b"; }],
    ["B2C channel", (next: ModeratedListingSnapshot) => { next.isB2CEnabled = false; }],
    ["B2B channel", (next: ModeratedListingSnapshot) => { next.isB2BEnabled = false; }],
    ["country of origin", (next: ModeratedListingSnapshot) => { next.origin = "SA"; }],
    ["minimum order quantity", (next: ModeratedListingSnapshot) => { next.moq = 5; }],
    ["tags", (next: ModeratedListingSnapshot) => { next.tags = ["connector", "new claim"]; }],
    ["image caption", (next: ModeratedListingSnapshot) => { next.images[0]!.altEn = "Unreviewed caption"; }],
    ["primary image", (next: ModeratedListingSnapshot) => { next.images.reverse(); }],
    ["image set", (next: ModeratedListingSnapshot) => { next.images.pop(); }],
  ])("returns an ACTIVE listing to review after a material %s edit", (_label, mutate) => {
    const before = approvedListing();
    const next = structuredClone(before);
    mutate(next);

    const changes = materialListingChanges(before, next);

    expect(changes).not.toEqual([]);
    expect(statusAfterSellerEdit({ status: "ACTIVE", publishedAt: new Date("2026-01-01") }, changes))
      .toEqual({ status: "PENDING_REVIEW", reviewRequired: true, approvalWithdrawn: true });
  });

  it("also closes the pause-edit-resume bypass for an approved inactive listing", () => {
    const before = approvedListing();
    const next = { ...before, nameEn: "Changed while paused" };

    expect(statusAfterSellerEdit(
      { status: "INACTIVE", publishedAt: new Date("2026-01-01") },
      materialListingChanges(before, next),
    )).toEqual({ status: "PENDING_REVIEW", reviewRequired: true, approvalWithdrawn: true });
  });

  it("keeps price and inventory changes live because they are explicitly nonmaterial", () => {
    expect(statusAfterSellerEdit(
      { status: "ACTIVE", publishedAt: new Date("2026-01-01") },
      ["PRICE", "INVENTORY"],
    )).toEqual({ status: "ACTIVE", reviewRequired: false, approvalWithdrawn: false });
  });

  it("does not requeue an unchanged listing or reorder-only tags", () => {
    const before = approvedListing();
    const next = structuredClone(before);
    next.tags.reverse();

    const changes = materialListingChanges(before, next);

    expect(changes).toEqual([]);
    expect(statusAfterSellerEdit({ status: "ACTIVE", publishedAt: new Date("2026-01-01") }, changes))
      .toEqual({ status: "ACTIVE", reviewRequired: false, approvalWithdrawn: false });
  });

  it("keeps a platform suspension or suppression through a seller edit, but voids the approval", () => {
    for (const status of ["SUPPRESSED", "SUSPENDED"] as const) {
      expect(statusAfterSellerEdit(
        { status, publishedAt: new Date("2026-01-01") },
        ["NAME_EN"],
      )).toEqual({ status, reviewRequired: false, approvalWithdrawn: true });
    }
  });
});
