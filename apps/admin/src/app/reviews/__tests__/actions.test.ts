import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getCurrentAdmin: vi.fn(),
  hideProductReview: vi.fn(),
  restoreProductReview: vi.fn(),
  revalidatePath: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ getCurrentAdmin: mocks.getCurrentAdmin }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("@avenick/database", () => ({
  hideProductReview: mocks.hideProductReview,
  restoreProductReview: mocks.restoreProductReview,
  ProductReviewError: class ProductReviewError extends Error {
    constructor(readonly code: string, message: string) {
      super(message);
    }
  },
  REVIEW_HIDE_REASON_MAX_LENGTH: 500,
}));

import { ProductReviewError } from "@avenick/database";
import { hideReviewAction, restoreReviewAction } from "../actions";

const form = (reason: string) => {
  const data = new FormData();
  data.set("reason", reason);
  return data;
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getCurrentAdmin.mockResolvedValue({ userId: "admin-1" });
});

describe("review moderation actions", () => {
  it("writes nothing for a caller who is not an admin", async () => {
    mocks.getCurrentAdmin.mockResolvedValue(null);
    expect(await hideReviewAction("review-1", {}, form("spam"))).toEqual({ error: "forbidden" });
    expect(await restoreReviewAction("review-1", {})).toEqual({ error: "forbidden" });
    expect(mocks.hideProductReview).not.toHaveBeenCalled();
    expect(mocks.restoreProductReview).not.toHaveBeenCalled();
  });

  it("requires a reason before hiding", async () => {
    expect(await hideReviewAction("review-1", {}, form("   "))).toEqual({ error: "reasonRequired" });
    expect(await hideReviewAction("review-1", {}, form("x".repeat(501)))).toEqual({ error: "reasonTooLong" });
    expect(mocks.hideProductReview).not.toHaveBeenCalled();
  });

  it("hides and restores as the signed-in admin", async () => {
    expect(await hideReviewAction("review-1", {}, form(" spam "))).toEqual({ ok: true });
    expect(mocks.hideProductReview).toHaveBeenCalledWith({ reviewId: "review-1", actorId: "admin-1", reason: "spam" });
    expect(await restoreReviewAction("review-1", {})).toEqual({ ok: true });
    expect(mocks.restoreProductReview).toHaveBeenCalledWith({ reviewId: "review-1", actorId: "admin-1" });
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/reviews");
  });

  it("tells a stale page apart from a failure", async () => {
    mocks.hideProductReview.mockRejectedValueOnce(new ProductReviewError("STATE_CHANGED", "stale"));
    expect(await hideReviewAction("review-1", {}, form("spam"))).toEqual({ error: "changed" });
    mocks.restoreProductReview.mockRejectedValueOnce(new Error("db down"));
    expect(await restoreReviewAction("review-1", {})).toEqual({ error: "failed" });
  });
});
