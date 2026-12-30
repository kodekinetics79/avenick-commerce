import { NextRequest, NextResponse } from "next/server";
import { getCurrentAdmin } from "@/lib/auth";
import { SellerNotRejectedError, reopenSellerApplication } from "@avenick/database";
import { log } from "@avenick/observability";
import { isRecordId } from "@avenick/utils";
import { z } from "zod";
import { readJsonBodyResult } from "@avenick/auth/rate-limit";

// The reason is written to the audit log beside the decision it reverses.
const ReopenSchema = z.object({ reason: z.string().trim().min(1).max(2000) });

export async function PUT(req: NextRequest, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  try {
    const admin = await getCurrentAdmin();
    if (!admin) return NextResponse.json({ success: false, error: "Forbidden" }, { status: 403 });
    if (!isRecordId(params.id))
      return NextResponse.json({ success: false, error: "Not found" }, { status: 404 });
    const bodyResult = await readJsonBodyResult(req, { maxBytes: 16 * 1024, maxArrayItems: 10, maxTotalNodes: 100 });
    if (!bodyResult.ok) return NextResponse.json({ success: false, error: bodyResult.error }, { status: bodyResult.status });
    const parsed = ReopenSchema.safeParse(bodyResult.data);
    if (!parsed.success)
      return NextResponse.json({ success: false, error: "Reason required" }, { status: 400 });
    const seller = await reopenSellerApplication(params.id, admin.userId, parsed.data.reason);
    return NextResponse.json({ success: true, data: { id: seller.id, status: seller.status } });
  } catch (error) {
    if (error instanceof SellerNotRejectedError) {
      return NextResponse.json(
        { success: false, code: "NOT_REJECTED", error: "This application is no longer rejected — reload to see its current state.", currentStatus: error.currentStatus },
        { status: 409 },
      );
    }
    if (error instanceof Error && error.message === "Seller not found") {
      return NextResponse.json({ success: false, error: "Not found" }, { status: 404 });
    }
    log.error("admin reopen seller failed", error, { scope: "sellers.reopen", sellerId: params.id });
    return NextResponse.json({ success: false, error: "Failed" }, { status: 500 });
  }
}
