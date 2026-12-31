"use server";

import { revalidatePath } from "next/cache";
import {
  ProductReviewError,
  REVIEW_HIDE_REASON_MAX_LENGTH,
  hideProductReview,
  restoreProductReview,
} from "@avenick/database";
import { getCurrentAdmin } from "@/lib/auth";

export type ModerationState = {
  ok?: true;
  error?: "forbidden" | "reasonRequired" | "reasonTooLong" | "changed" | "failed";
};

async function decide(run: (actorId: string) => Promise<void>): Promise<ModerationState> {
  const admin = await getCurrentAdmin();
  if (!admin) return { error: "forbidden" };
  try {
    await run(admin.userId);
  } catch (error) {
    if (error instanceof ProductReviewError && error.code === "STATE_CHANGED") return { error: "changed" };
    return { error: "failed" };
  }
  revalidatePath("/reviews");
  return { ok: true };
}

export async function hideReviewAction(
  reviewId: string,
  _previous: ModerationState,
  formData: FormData,
): Promise<ModerationState> {
  const reason = String(formData.get("reason") ?? "").trim();
  if (!reason) return { error: "reasonRequired" };
  if (reason.length > REVIEW_HIDE_REASON_MAX_LENGTH) return { error: "reasonTooLong" };
  return decide((actorId) => hideProductReview({ reviewId, actorId, reason }));
}

export async function restoreReviewAction(reviewId: string, _previous: ModerationState): Promise<ModerationState> {
  return decide((actorId) => restoreProductReview({ reviewId, actorId }));
}
