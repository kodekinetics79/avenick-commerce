import { describe, expect, it, vi } from "vitest";
import type { Prisma } from "@prisma/client";

const mocks = vi.hoisted(() => ({ create: vi.fn() }));
// Only the database boundary is substituted: the real review service still
// validates input, fences the actor, checks delivery and translates the error.
vi.mock("../index", () => ({
  AuditAction: { CREATE: "CREATE" },
  db: {
    $transaction: (run: (tx: unknown) => Promise<unknown>) =>
      run({
        $executeRaw: async () => 1,
        user: { findUnique: async () => ({ id: "buyer", status: "ACTIVE", deletedAt: null }) },
        product: { findFirst: async () => ({ id: "product", sellerId: "seller" }) },
        order: { count: async () => 1 },
        productReview: { create: mocks.create },
      }),
  },
}));

import { createProductReview, ProductReviewError } from "../services/product-reviews";

function driverError(code: string) {
  // A second Prisma runtime (as bundled by Next) has a different constructor
  // identity but the same documented driver code and error name.
  return Object.assign(new Error("Database write refused"), {
    name: "PrismaClientKnownRequestError",
    code,
    clientVersion: "5.22.0",
  }) as Prisma.PrismaClientKnownRequestError;
}

describe("review errors across a Prisma bundle boundary", () => {
  it("reports a duplicate as ALREADY_REVIEWED even from another Prisma runtime", async () => {
    mocks.create.mockRejectedValueOnce(driverError("P2002"));
    const failure = await createProductReview({
      productId: "product",
      userId: "buyer",
      rating: 5,
    }).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ProductReviewError);
    expect(failure).toMatchObject({ code: "ALREADY_REVIEWED" });
  });

  it("preserves unrelated database errors instead of reporting a duplicate", async () => {
    const failure = driverError("P2003");
    mocks.create.mockRejectedValueOnce(failure);
    await expect(
      createProductReview({ productId: "product", userId: "buyer", rating: 5 }),
    ).rejects.toBe(failure);
  });
});
