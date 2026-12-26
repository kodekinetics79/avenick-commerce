import { NextResponse } from "next/server";
import { decideRFQ, getBuyerRFQDealLedger } from "@avenick/database";
import { z } from "zod";
import { getServerB2BContext } from "@/lib/b2b-server";
import { checkRateLimit, RATE_LIMITS, readJsonBodyResult } from "@avenick/auth/rate-limit";

export const dynamic = "force-dynamic";

const DecisionSchema = z.object({
  decision: z.enum(["ACCEPTED", "REJECTED"]),
  expectedQuoteVersion: z.number().int().nonnegative(),
});

export async function GET(_request: Request, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const ctx = await getServerB2BContext();
  if (!ctx) {
    return NextResponse.json(
      { success: false, error: "Company account required" },
      { status: 401 },
    );
  }

  const rfq = await getBuyerRFQDealLedger({
    rfqId: params.id,
    actorId: ctx.userId,
    companyId: ctx.companyId,
  });
  if (!rfq) return NextResponse.json({ success: false, error: "RFQ not found" }, { status: 404 });
  return NextResponse.json({ success: true, data: rfq });
}

export async function PATCH(request: Request, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const ctx = await getServerB2BContext();
  if (!ctx) {
    return NextResponse.json(
      { success: false, error: "Company account required" },
      { status: 401 },
    );
  }

  const limit = await checkRateLimit(RATE_LIMITS.companyRfqWrite, ctx.userId);
  if (!limit.ok) {
    return NextResponse.json(
      { success: false, error: "Too many quote updates. Try again later." },
      {
        status: 429,
        headers: { "Retry-After": String(Math.max(1, Math.ceil((limit.resetAt - Date.now()) / 1000))) },
      },
    );
  }

  const bodyResult = await readJsonBodyResult(request, { maxBytes: 16 * 1024, maxArrayItems: 10, maxTotalNodes: 100 });
  if (!bodyResult.ok) return NextResponse.json({ success: false, error: bodyResult.error }, { status: bodyResult.status });
  const parsed = DecisionSchema.safeParse(bodyResult.data);
  if (!parsed.success) {
    return NextResponse.json({ success: false, error: "Invalid RFQ decision" }, { status: 400 });
  }

  try {
    const rfq = await decideRFQ({
      rfqId: params.id,
      buyerId: ctx.userId,
      companyId: ctx.companyId,
      decision: parsed.data.decision,
      expectedQuoteVersion: parsed.data.expectedQuoteVersion,
    });
    return NextResponse.json({ success: true, data: rfq });
  } catch {
    return NextResponse.json({ success: false, error: "RFQ cannot be updated" }, { status: 409 });
  }
}
