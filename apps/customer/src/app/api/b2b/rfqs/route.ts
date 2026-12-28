import { NextResponse } from "next/server";
import { createInvitedRFQ, getRFQsForBuyer } from "@avenick/database";
import { z } from "zod";
import { getServerB2BContext } from "@/lib/b2b-server";
import { companyCurrencyForCountry } from "@/lib/company-currency";
import { checkRateLimit, RATE_LIMITS, readJsonBodyLimited, requestBodyErrorStatus } from "@avenick/auth/rate-limit";
import { log } from "@avenick/observability";

export const dynamic = "force-dynamic";

// Match exact service refusals; unexpected persistence diagnostics stay private.
const CREATE_REFUSALS = new Map<string, number>([
  ["Invited suppliers must be distinct valid records", 400],
  ["Supplier response deadline must be in the future", 400],
  ["Award deadline must be later than the supplier response deadline", 400],
  ["Required delivery date must be later than the award deadline", 400],
  ["An active current company membership is required", 403],
  ["Current company role required: COMPANY_ADMIN or COMPANY_BUYER", 403],
  ["RFQ creation key was already used for different requirements", 409],
  ["Every invited supplier must be active", 409],
  ["Referenced RFQ products must be active for business purchasing", 409],
]);

const CreateRFQSchema = z.object({
  notes: z.string().trim().max(2000).optional(),
  requiredBy: z.string().datetime(),
  responseDueAt: z.string().datetime(),
  awardByAt: z.string().datetime(),
  creationKey: z.string().trim().min(1).max(200),
  sellerIds: z.array(z.string().trim().min(1).max(128)).min(1).max(20),
  items: z.array(z.object({
    nameEn: z.string().trim().min(2).max(300),
    quantity: z.number().int().positive().max(1_000_000),
    notes: z.string().trim().max(500).optional(),
    productId: z.string().trim().min(1).max(128).optional(),
  })).min(1).max(50),
});

export async function GET() {
  const ctx = await getServerB2BContext();
  if (!ctx) {
    return NextResponse.json({ success: false, error: "Company account required" }, { status: 401 });
  }

  const rfqs = await getRFQsForBuyer({ buyerId: ctx.userId, companyId: ctx.companyId });
  return NextResponse.json({ success: true, data: rfqs });
}

export async function POST(request: Request) {
  const ctx = await getServerB2BContext();
  if (!ctx) {
    return NextResponse.json({ success: false, error: "Company account required" }, { status: 401 });
  }

  const limit = await checkRateLimit(RATE_LIMITS.companyRfqCreate, ctx.userId);
  if (!limit.ok) {
    return NextResponse.json(
      { success: false, error: "Too many quote requests. Try again later." },
      {
        status: 429,
        headers: { "Retry-After": String(Math.max(1, Math.ceil((limit.resetAt - Date.now()) / 1000))) },
      },
    );
  }

  let body: unknown;
  try {
    body = await readJsonBodyLimited(request);
  } catch (error) {
    const status = requestBodyErrorStatus(error);
    if (status) return NextResponse.json(
      { success: false, error: status === 413 ? "Request body is too large" : "Invalid JSON body" },
      { status },
    );
    throw error;
  }
  const parsed = CreateRFQSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { success: false, error: parsed.error.issues[0]?.message ?? "Invalid RFQ" },
      { status: 400 },
    );
  }

  try {
    const rfq = await createInvitedRFQ({
      buyerId: ctx.userId,
      companyId: ctx.companyId,
      currency: companyCurrencyForCountry(ctx.company.country),
      creationKey: parsed.data.creationKey,
      responseDueAt: new Date(parsed.data.responseDueAt),
      awardByAt: new Date(parsed.data.awardByAt),
      sellerIds: parsed.data.sellerIds,
      notes: parsed.data.notes,
      requiredBy: new Date(parsed.data.requiredBy),
      items: parsed.data.items,
    });
    return NextResponse.json({ success: true, data: { id: rfq.id } }, { status: 201 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    const status = CREATE_REFUSALS.get(message);
    if (status) return NextResponse.json({ success: false, error: message }, { status });
    log.error("company RFQ creation failed", error, { path: "/api/b2b/rfqs" });
    return NextResponse.json({ success: false, error: "Unable to create quote request" }, { status: 500 });
  }
}
