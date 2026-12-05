import { NextRequest, NextResponse } from "next/server";
import { getCurrentAdmin } from "@/lib/auth";
import { SellerNotPendingError, approveSeller } from "@avenick/database";
import { log } from "@avenick/observability";
import { isRecordId } from "@avenick/utils";

/** The queue page was stale: the application was already decided, and nothing was written. */
const ALREADY_DECIDED =
  "This seller application was already decided — reload to see its current state.";

export async function PUT(_req: NextRequest, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  try {
    const admin = await getCurrentAdmin();
    if (!admin) return NextResponse.json({ success: false, error: "Forbidden" }, { status: 403 });
    if (!isRecordId(params.id))
      return NextResponse.json({ success: false, error: "Not found" }, { status: 404 });
    const seller = await approveSeller(params.id, admin.userId);
    return NextResponse.json({ success: true, data: seller });
  } catch (error) {
    if (error instanceof Error && error.name === "SellerApprovalEvidenceError") {
      return NextResponse.json(
        { success: false, error: error.message, code: "SELLER_EVIDENCE_INCOMPLETE" },
        { status: 409 },
      );
    }
    // A stale-page refusal is an expected outcome, told apart from a failure so
    // the reviewer reloads instead of retrying a decision that cannot land.
    if (error instanceof SellerNotPendingError) {
      return NextResponse.json(
        { success: false, error: ALREADY_DECIDED, currentStatus: error.currentStatus },
        { status: 409 },
      );
    }
    if (error instanceof Error && error.message === "Seller not found") {
      return NextResponse.json({ success: false, error: "Not found" }, { status: 404 });
    }
    log.error("admin approve seller failed", error, {
      scope: "sellers.approve",
      sellerId: params.id,
    });
    return NextResponse.json({ success: false, error: "Failed" }, { status: 500 });
  }
}
