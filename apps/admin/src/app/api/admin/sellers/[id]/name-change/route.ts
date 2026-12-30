import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentAdmin } from "@/lib/auth";
import { SellerNameChangeError, decideSellerNameChange } from "@avenick/database";
import { readJsonBodyResult } from "@avenick/auth/rate-limit";
import { log } from "@avenick/observability";
import { isRecordId } from "@avenick/utils";

// The names are the ones the reviewer was shown: the service writes nothing if
// the seller has asked for something else since. A rejection reason is audited
// and sent to the store owner.
const Shown = { businessNameEn: z.string().max(200), businessNameAr: z.string().max(200).nullable() };
const DecisionSchema = z.discriminatedUnion("decision", [
  z.object({ decision: z.literal("approve"), ...Shown }),
  z.object({ decision: z.literal("reject"), ...Shown, reason: z.string().trim().min(1).max(2000) }),
]);

export async function PUT(req: NextRequest, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  try {
    const admin = await getCurrentAdmin();
    if (!admin) return NextResponse.json({ success: false, error: "Forbidden" }, { status: 403 });
    if (!isRecordId(params.id))
      return NextResponse.json({ success: false, error: "Not found" }, { status: 404 });
    const body = await readJsonBodyResult(req, { maxBytes: 16 * 1024, maxArrayItems: 10, maxTotalNodes: 100 });
    if (!body.ok) return NextResponse.json({ success: false, error: body.error }, { status: body.status });
    const parsed = DecisionSchema.safeParse(body.data);
    if (!parsed.success)
      return NextResponse.json({ success: false, error: "Check the decision and give a reason to reject" }, { status: 400 });
    const { decision, businessNameEn, businessNameAr } = parsed.data;
    await decideSellerNameChange({
      sellerId: params.id,
      actorId: admin.userId,
      decision,
      expected: { businessNameEn, businessNameAr },
      ...(parsed.data.decision === "reject" ? { reason: parsed.data.reason } : {}),
    });
    return NextResponse.json({ success: true });
  } catch (error) {
    if (error instanceof SellerNameChangeError)
      return NextResponse.json({ success: false, error: error.message }, { status: 409 });
    log.error("admin seller name change decision failed", error, { scope: "sellers.nameChange", sellerId: params.id });
    return NextResponse.json({ success: false, error: "Failed" }, { status: 500 });
  }
}
