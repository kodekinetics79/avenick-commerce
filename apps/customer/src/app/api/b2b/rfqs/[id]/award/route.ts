import { NextResponse } from "next/server";
import { acceptSupplierQuote } from "@avenick/database";
import { RECORD_ID } from "@avenick/utils";
import { z } from "zod";
import { getServerB2BContext } from "@/lib/b2b-server";
import { readJsonBodyResult } from "@avenick/auth/rate-limit";
import { log } from "@avenick/observability";

export const dynamic = "force-dynamic";

const AwardSchema = z.object({
  quoteId: z.string().regex(RECORD_ID),
  deliverySiteId: z.string().regex(RECORD_ID).optional(),
  expectedFingerprint: z.string().regex(/^[a-f0-9]{64}$/i),
});

// Only exact business refusals from acceptSupplierQuote are public. Persistence
// diagnostics can contain these words too; substring matching is not a boundary.
const AWARD_REFUSALS = new Map<string, number>([
  ["Supplier quote not found", 404],
  ["Delivery site not found for this company", 404],
  ["Purchase order delivery site is already fixed", 409],
  ["Only a company admin may award another buyer's RFQ", 403],
  ["An active current company membership is required", 403],
  ["Current company role required: COMPANY_ADMIN or COMPANY_BUYER", 403],
  ["Idempotency-Key was already used for a different request", 409],
  ["Another supplier quote has already been accepted", 409],
  ["This RFQ is no longer open for a supplier award", 409],
  ["Only a submitted supplier quote can be accepted", 409],
  ["The supplier invitation is no longer awardable", 409],
  ["This supplier quote has expired", 409],
  ["This RFQ has expired", 409],
  ["The RFQ award deadline has passed", 409],
  ["The quoted seller is no longer active", 409],
  ["RFQ requirements changed after this quote was submitted", 409],
  ["A mapped seller product is no longer available for this quote", 409],
  ["Supplier quote changed concurrently; reload and retry", 409],
]);

export async function POST(request: Request, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const ctx = await getServerB2BContext();
  if (!ctx) {
    return NextResponse.json(
      { success: false, error: "Active company account required" },
      { status: 401 },
    );
  }
  if (!RECORD_ID.test(params.id)) {
    return NextResponse.json(
      { success: false, error: "Supplier quote not found" },
      { status: 404 },
    );
  }
  const bodyResult = await readJsonBodyResult(request, { maxBytes: 16 * 1024, maxArrayItems: 10, maxTotalNodes: 100 });
  if (!bodyResult.ok) return NextResponse.json({ success: false, error: bodyResult.error }, { status: bodyResult.status });
  const parsed = AwardSchema.safeParse(bodyResult.data);
  if (!parsed.success) {
    return NextResponse.json(
      { success: false, error: "Invalid quote award request" },
      { status: 400 },
    );
  }

  try {
    const result = await acceptSupplierQuote({
      rfqId: params.id,
      quoteId: parsed.data.quoteId,
      companyId: ctx.companyId,
      actorId: ctx.userId,
      expectedFingerprint: parsed.data.expectedFingerprint,
      deliverySiteId: parsed.data.deliverySiteId,
    });
    return NextResponse.json({
      success: true,
      data: {
        quoteId: result.quote.id,
        purchaseOrder: {
          id: result.purchaseOrder.id,
          poNumber: result.purchaseOrder.poNumber,
          status: result.purchaseOrder.status,
        },
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    const status = AWARD_REFUSALS.get(message);
    if (status) return NextResponse.json({ success: false, error: message }, { status });
    log.error("supplier quote award failed", error, { path: "/api/b2b/rfqs/[id]/award" });
    return NextResponse.json(
      { success: false, error: "Supplier quote could not be awarded" },
      { status: 500 },
    );
  }
}
