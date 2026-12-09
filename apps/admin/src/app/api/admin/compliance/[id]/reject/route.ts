import { NextRequest, NextResponse } from "next/server";
import { getCurrentAdmin } from "@/lib/auth";
import { DocumentNotPendingError, reviewDocument } from "@avenick/database";
import { log } from "@avenick/observability";
import { isRecordId } from "@avenick/utils";
import { z } from "zod";
import { readJsonBodyResult } from "@avenick/auth/rate-limit";

// A rejection reason is written to the audit log and shown to the seller, so
// it must be a real sentence, not an empty string or an arbitrary payload.
const RejectSchema = z.object({ reason: z.string().trim().min(1).max(2000) });

/** The page was stale: the row was already decided or replaced by a newer upload, and nothing was written. */
const ALREADY_DECIDED = "This item was already decided — reload to see its current state.";

export async function PUT(req: NextRequest, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  try {
    const admin = await getCurrentAdmin();
    if (!admin) return NextResponse.json({ success: false, error: "Forbidden" }, { status: 403 });
    if (!isRecordId(params.id))
      return NextResponse.json({ success: false, error: "Not found" }, { status: 404 });
    const bodyResult = await readJsonBodyResult(req, { maxBytes: 16 * 1024, maxArrayItems: 10, maxTotalNodes: 100 });
    if (!bodyResult.ok) return NextResponse.json({ success: false, error: bodyResult.error }, { status: bodyResult.status });
    const parsed = RejectSchema.safeParse(bodyResult.data);
    if (!parsed.success)
      return NextResponse.json({ success: false, error: "Reason required" }, { status: 400 });
    const doc = await reviewDocument(params.id, "REJECTED", admin.userId, parsed.data.reason);
    return NextResponse.json({ success: true, data: doc });
  } catch (error) {
    // A stale-page refusal is an expected outcome, told apart from a failure
    // so the caller can reload instead of retrying a decision that cannot land.
    if (error instanceof DocumentNotPendingError) {
      return NextResponse.json(
        { success: false, error: ALREADY_DECIDED, currentStatus: error.currentStatus },
        { status: 409 },
      );
    }
    // The service reports a missing row by message; it is the caller's stale
    // reference, not a platform failure.
    if (error instanceof Error && error.message === "Seller document not found") {
      return NextResponse.json({ success: false, error: "Not found" }, { status: 404 });
    }
    log.error("admin reject document failed", error, {
      scope: "compliance.reject",
      documentId: params.id,
    });
    return NextResponse.json({ success: false, error: "Failed" }, { status: 500 });
  }
}
