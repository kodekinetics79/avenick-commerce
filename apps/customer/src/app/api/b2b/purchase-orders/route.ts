import { NextResponse } from "next/server";
import { catalogPurchaseOrderFingerprint, createGovernedPurchaseOrder, db, type Currency } from "@avenick/database";
import { CreatePurchaseOrderHeadersSchema, CreatePurchaseOrderRequestSchema } from "@avenick/contracts";
import { getServerB2BContext, B2B_APPROVER_ROLES } from "@/lib/b2b-server";
import { companyCurrencyForCountry } from "@/lib/company-currency";
import { readJsonBodyLimited, requestBodyErrorStatus } from "@avenick/auth/rate-limit";

export const dynamic = "force-dynamic";

export async function GET() {
  const ctx = await getServerB2BContext();
  if (!ctx) {
    return NextResponse.json({ success: false, error: "Active company account required" }, { status: 401 });
  }

  const [purchaseOrders, policies] = await Promise.all([
    db.purchaseOrder.findMany({
      where: { companyId: ctx.companyId },
      orderBy: { createdAt: "desc" },
      take: 100,
      include: { items: true },
    }),
    db.approvalPolicy.findMany({ where: { companyId: ctx.companyId, isActive: true } }),
  ]);
  const requesterIds = [...new Set(purchaseOrders.map((po) => po.requesterId))];
  const users = await db.user.findMany({
    where: { id: { in: requesterIds } },
    select: { id: true, firstName: true, lastName: true },
  });

  return NextResponse.json({
    success: true,
    data: {
      company: { nameEn: ctx.company.nameEn, country: ctx.company.country },
      memberRole: ctx.member.role,
      spendLimit: ctx.member.spendLimit,
      isApprover: B2B_APPROVER_ROLES.includes(ctx.member.role),
      purchaseOrders,
      deliverySites: await db.address.findMany({ where: { companyId: ctx.companyId }, select: { id: true, label: true, line1: true, city: true }, orderBy: [{ isDefault: "desc" }, { label: "asc" }] }),
      policies,
      requesters: users,
    },
  });
}

export async function POST(request: Request) {
  const ctx = await getServerB2BContext();
  if (!ctx) {
    return NextResponse.json({ success: false, error: "Active company account required" }, { status: 401 });
  }

  const headers = CreatePurchaseOrderHeadersSchema.safeParse({ "idempotency-key": request.headers.get("Idempotency-Key") ?? undefined });
  if (!headers.success) return NextResponse.json({ success: false, error: "A valid Idempotency-Key of 1–128 characters is required" }, { status: 400 });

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
  const parsed = CreatePurchaseOrderRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { success: false, error: parsed.error.issues[0]?.message ?? "Invalid purchase order" },
      { status: 400 },
    );
  }

  // Approval policies and member spend limits are amounts in the company's
  // currency, so an order in another one is matched against none of them.
  const companyCurrency = companyCurrencyForCountry(ctx.company.country);
  if (parsed.data.currency !== companyCurrency) {
    return NextResponse.json(
      { success: false, error: `Purchase orders for this company must be in ${companyCurrency}` },
      { status: 400 },
    );
  }

  try {
    const input = {
      companyId: ctx.companyId,
      requesterId: ctx.userId,
      requesterSpendLimit: ctx.member.spendLimit == null ? null : Number(ctx.member.spendLimit),
      currency: parsed.data.currency as Currency,
      items: parsed.data.items,
      notes: parsed.data.notes,
      deliverySiteId: parsed.data.deliverySiteId,
      requiredDate: parsed.data.requiredDate ? new Date(parsed.data.requiredDate) : undefined,
    };
    const purchaseOrder = await createGovernedPurchaseOrder({ ...input, creationKey: headers.data["idempotency-key"], requestFingerprint: catalogPurchaseOrderFingerprint(input) });

    return NextResponse.json({
      success: true,
      data: {
        purchaseOrder,
        message: purchaseOrder.status === "PENDING_APPROVAL"
          ? "Purchase order created with authoritative product lines and routed for approval."
          : "Purchase order created with authoritative product lines and auto-approved.",
      },
    }, { status: 201 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (message === "Idempotency-Key was already used for a different request") {
      return NextResponse.json({ success: false, error: message }, { status: 409 });
    }
    const businessRefusal = [
      "Delivery site not found for this company", "An active current company membership is required",
      "Purchase order must contain at least one product line",
      "Purchase-order quantity must be a positive whole number within the checkout limit",
      "Combined purchase-order quantity exceeds the checkout limit",
    ].includes(message) || /^(?:Product .+ is not available for B2B purchasing|Seller for ".+" is unavailable|No active B2B [A-Z]{3} price for ".+"|Selected variant is unavailable for ".+"|Select a product variant for ".+"|Minimum order quantity for ".+" is [0-9]+)$/.test(message);
    if (businessRefusal) return NextResponse.json({ success: false, error: "Purchase order requirements changed; review the items and delivery site" }, { status: 409 });
    // Do not expose Prisma, SQL, catalogue identifiers or connection details.
    return NextResponse.json({ success: false, error: "Unable to create purchase order" }, { status: 500 });
  }
}
