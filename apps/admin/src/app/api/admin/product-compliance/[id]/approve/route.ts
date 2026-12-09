import { NextResponse } from "next/server";
import { getCurrentAdmin } from "@/lib/auth";
import { DocumentNotPendingError, reviewProductCompliance } from "@avenick/database";
import { log } from "@avenick/observability";
import { isRecordId } from "@avenick/utils";

export async function PUT(_request: Request, props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  try {
    const admin = await getCurrentAdmin();
    if (!admin) return NextResponse.json({ success: false, error: "Forbidden" }, { status: 403 });
    if (!isRecordId(id)) return NextResponse.json({ success: false, error: "Not found" }, { status: 404 });
    const document = await reviewProductCompliance(id, "APPROVED", admin.userId);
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
    log.error("admin approve product document failed", error, { scope: "product-compliance.approve", documentId: id });
    return NextResponse.json({ success: false, error: "Failed" }, { status: 500 });
  }
}
