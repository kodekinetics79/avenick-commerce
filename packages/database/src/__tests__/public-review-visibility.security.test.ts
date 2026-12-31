import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ findFirst: vi.fn(), groupBy: vi.fn(), aggregate: vi.fn() }));

vi.mock("../index", () => ({
  db: {
    product: { findFirst: mocks.findFirst },
    productReview: { groupBy: mocks.groupBy, aggregate: mocks.aggregate },
  },
}));

import { attachProductRatings, getProductBySlug } from "../services/products";

const SYNTHETIC_REVIEW_FILTER = {
  AND: [
    {
      OR: [
        { title: null },
        { NOT: { title: { startsWith: "[DEMO REVIEW — not a real customer]" } } },
      ],
    },
    {
      OR: [
        { body: null },
        { NOT: { body: { startsWith: "[DEMO REVIEW — not a real customer]" } } },
      ],
    },
    { NOT: { user: { email: { endsWith: "@demo-reviewer.avenick.test" } } } },
    { hiddenAt: null },
  ],
};

beforeEach(() => {
  mocks.findFirst.mockReset();
  mocks.groupBy.mockReset().mockResolvedValue([]);
  mocks.aggregate.mockReset().mockResolvedValue({ _avg: { rating: null }, _count: { _all: 0 } });
});

describe("public review visibility", () => {
  it("excludes synthetic stage reviews from catalogue rating aggregates", async () => {
    await attachProductRatings([{ id: "product-1" }]);

    expect(mocks.groupBy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          productId: { in: ["product-1"] },
          ...SYNTHETIC_REVIEW_FILTER,
        }),
      }),
    );
  });

  it("uses the same exclusion for the visible review window, count, and seller standing", async () => {
    mocks.findFirst.mockResolvedValue({
      id: "product-1",
      sellerId: "seller-1",
      slug: "product-1",
      status: "ACTIVE",
      inventory: [],
      variants: [],
      prices: [],
      reviews: [],
      compliance: [],
      _count: { reviews: 0 },
      seller: {
        id: "seller-1",
        businessNameEn: "Seller",
        businessNameAr: null,
        tier: "STANDARD",
        city: "Dubai",
        country: "AE",
        documents: [],
      },
    });

    await getProductBySlug("product-1");

    const query = mocks.findFirst.mock.calls[0]![0];
    expect(query.include.reviews.where).toEqual(SYNTHETIC_REVIEW_FILTER);
    expect(query.include._count.select.reviews.where).toEqual(SYNTHETIC_REVIEW_FILTER);
    expect(mocks.aggregate).toHaveBeenCalledWith({
      where: { product: { sellerId: "seller-1" }, ...SYNTHETIC_REVIEW_FILTER },
      _avg: { rating: true },
      _count: { _all: true },
    });
  });
});
