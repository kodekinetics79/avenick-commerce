import { NextResponse } from "next/server";
import { z } from "zod";
import { readJsonBodyResult } from "@avenick/auth/rate-limit";
import { getCurrentAdmin } from "@/lib/auth";
import { DocumentNotPendingError, reviewProductCompliance } from "@avenick/database";
import { log } from "@avenick/observability";
import { isRecordId } from "@avenick/utils";

const RejectSchema = z.object({ reason: z.string().trim().min(1).max(2000) });

export async function PUT(request: Request, props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  try {
    const admin = await getCurrentAdmin();
    if (!admin) return NextResponse.json({ success: false, error: "Forbidden" }, { status: 403 });
    if (!isRecordId(id)) return NextResponse.json({ success: false, error: "Not found" }, { status: 404 });
    const body = await readJsonBodyResult(request, { maxBytes: 16 * 1024, maxArrayItems: 10, maxTotalNodes: 100 });
    if (!body.ok) return NextResponse.json({ success: false, error: body.error }, { status: body.status });
    const parsed = RejectSchema.safeParse(body.data);
    if (!parsed.success) return NextResponse.json({ success: false, error: "Reason required" }, { status: 400 });
    const document = await reviewProductCompliance(id, "REJECTED", admin.userId, parsed.data.reason);
    return NextResponse.json({ success: true, data: document });
  } catch (error) {
    if (error instanceof DocumentNotPendingError) {
      return NextResponse.json(
        { success: false, error: "This item was already decided — reload to see its current state.", currentStatus: error.currentStatus },
        { status: 409 },
      );
    }
    if (error instanceof Error && error.message === "Product compliance document not found") {
      return NextResponse.json({ success: false, error: "Not found" }, { status: 404 });
    }
    log.error("admin reject product document failed", error, { scope: "product-compliance.reject", documentId: id });
    return NextResponse.json({ success: false, error: "Failed" }, { status: 500 });
  }
}
