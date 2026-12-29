import { NextRequest, NextResponse } from "next/server";
import { getCurrentAdmin } from "@/lib/auth";
import { ProductChangedError, ProductNotPendingError, approveProduct } from "@avenick/database";
import { log } from "@avenick/observability";
import { isRecordId } from "@avenick/utils";
import { z } from "zod";
import { readJsonBodyResult } from "@avenick/auth/rate-limit";

/** The listing's updatedAt as the caller read it, so nobody approves content they did not see. */
const ApproveSchema = z.object({ updatedAt: z.string().datetime() });

/** The page was stale: the listing was already decided, withdrawn or suppressed, and nothing was written. */
const ALREADY_DECIDED = "This product was already decided — reload to see its current state.";

export async function PUT(req: NextRequest, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  try {
    const admin = await getCurrentAdmin();
    if (!admin) return NextResponse.json({ success: false, error: "Forbidden" }, { status: 403 });
    if (!isRecordId(params.id))
      return NextResponse.json({ success: false, error: "Not found" }, { status: 404 });
    const bodyResult = await readJsonBodyResult(req, { maxBytes: 16 * 1024, maxArrayItems: 10, maxTotalNodes: 100 });
    if (!bodyResult.ok) return NextResponse.json({ success: false, error: bodyResult.error }, { status: bodyResult.status });
    const parsed = ApproveSchema.safeParse(bodyResult.data);
    if (!parsed.success)
      return NextResponse.json({ success: false, error: "The reviewed listing's updatedAt is required" }, { status: 400 });
    const product = await approveProduct(params.id, admin.userId, new Date(parsed.data.updatedAt));
    return NextResponse.json({ success: true, data: product });
  } catch (error) {
    if (error instanceof Error && error.name === "ProductApprovalEvidenceError") {
      return NextResponse.json(
        { success: false, error: error.message, code: "PRODUCT_EVIDENCE_INCOMPLETE" },
        { status: 409 },
      );
    }
    // A stale-page refusal is an expected outcome, told apart from a failure
    // so the caller can reload instead of retrying a decision that cannot land.
    if (error instanceof ProductNotPendingError) {
      return NextResponse.json(
        { success: false, error: ALREADY_DECIDED, currentStatus: error.currentStatus },
        { status: 409 },
      );
    }
    if (error instanceof ProductChangedError) {
      return NextResponse.json({ success: false, error: error.message, code: "PRODUCT_CHANGED" }, { status: 409 });
    }
    // The service reports a missing (or soft-deleted) listing by message; it
    // is the caller's stale reference, not a platform failure.
    if (error instanceof Error && error.message === "Product not found") {
      return NextResponse.json({ success: false, error: "Not found" }, { status: 404 });
    }
    log.error("admin approve product failed", error, {
      scope: "products.approve",
      productId: params.id,
    });
    return NextResponse.json({ success: false, error: "Failed" }, { status: 500 });
  }
}

// Allow GET for form action
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  return PUT(req, ctx);
}
