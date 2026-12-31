import { NextResponse } from "next/server";
import { db, placeGovernedPurchaseOrder, transitionGovernedPurchaseOrder } from "@avenick/database";
import { z } from "zod";
import { getServerB2BContext, B2B_APPROVER_ROLES } from "@/lib/b2b-server";
import { readJsonBodyResult } from "@avenick/auth/rate-limit";
import { log } from "@avenick/observability";
import { isCommerceRefusal } from "@/lib/commerce-refusals";

export const dynamic = "force-dynamic";

function failure(error: unknown, fallback: string) {
  if (isCommerceRefusal(error)) return NextResponse.json({ success: false, error: error.message }, { status: 409 });
  log.error("purchase-order transition failed", error, { path: "/api/b2b/purchase-orders/[id]" });
  return NextResponse.json({ success: false, error: fallback }, { status: 500 });
}

const TransitionSchema = z.object({
  action: z.enum(["approve", "reject", "order", "cancel"]),
  deliverySiteId: z.string().min(1).max(128).optional(),
});

export async function PATCH(request: Request, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const ctx = await getServerB2BContext();
  if (!ctx) {
    return NextResponse.json(
      { success: false, error: "Active company account required" },
      { status: 401 },
    );
  }

  const bodyResult = await readJsonBodyResult(request, { maxBytes: 16 * 1024, maxArrayItems: 10, maxTotalNodes: 100 });
  if (!bodyResult.ok) return NextResponse.json({ success: false, error: bodyResult.error }, { status: bodyResult.status });
  const parsed = TransitionSchema.safeParse(bodyResult.data);
  if (!parsed.success) {
    return NextResponse.json({ success: false, error: "Invalid transition" }, { status: 400 });
  }

  const po = await db.purchaseOrder.findUnique({
    where: { id: params.id },
    include: { items: true },
  });
  if (!po || po.companyId !== ctx.companyId) {
    return NextResponse.json(
      { success: false, error: "Purchase order not found" },
      { status: 404 },
    );
  }

  const action = parsed.data.action;
  const isRequester = po.requesterId === ctx.userId;
  const genericApprover = B2B_APPROVER_ROLES.includes(ctx.member.role);

  const governingPolicy = await db.approvalPolicy.findFirst({
    where: {
      companyId: ctx.companyId,
      isActive: true,
      currency: po.currency,
      thresholdAmount: { lte: po.total },
    },
    orderBy: { thresholdAmount: "desc" },
  });
  const policyApprover =
    !governingPolicy ||
    ctx.member.role === "COMPANY_ADMIN" ||
    ctx.member.role === governingPolicy.approverRole;
  const isApprover = genericApprover && policyApprover;

  if (["approve", "reject"].includes(action) && !isApprover) {
    return NextResponse.json(
      {
        success: false,
        error: governingPolicy
          ? `Approval requires ${governingPolicy.approverRole}`
          : "Approver role required",
      },
      { status: 403 },
    );
  }
  if (["order", "cancel"].includes(action) && !genericApprover && !isRequester) {
    return NextResponse.json(
      { success: false, error: "Only an approver or the PO requester can do this" },
      { status: 403 },
    );
  }

  if (action === "approve" && isRequester) {
    const alternativeApprovers = await db.companyMember.count({
      where: {
        companyId: ctx.companyId,
        isActive: true,
        userId: { not: ctx.userId },
        // Someone who cannot sign in is not a second checker.
        user: { status: "ACTIVE", deletedAt: null },
        role: governingPolicy
          ? { in: ["COMPANY_ADMIN", governingPolicy.approverRole] }
          : { in: ["COMPANY_ADMIN", "COMPANY_APPROVER"] },
      },
    });
    if (alternativeApprovers > 0 || ctx.member.role !== "COMPANY_ADMIN") {
      return NextResponse.json(
        {
          success: false,
          error: "Maker/checker control: you cannot approve your own purchase order",
        },
        { status: 403 },
      );
    }
  }

  const allowed: Record<typeof action, string[]> = {
    approve: ["PENDING_APPROVAL"],
    reject: ["PENDING_APPROVAL"],
    order: ["APPROVED", "PLACING", "ORDERED"],
    cancel: ["DRAFT", "PENDING_APPROVAL", "APPROVED"],
  };
  if (!allowed[action].includes(po.status)) {
    return NextResponse.json(
      { success: false, error: "Transition is not allowed" },
      { status: 409 },
    );
  }

  if (
    action === "order" &&
    ctx.member.spendLimit != null &&
    Number(po.total) > Number(ctx.member.spendLimit) &&
    !genericApprover
  ) {
    return NextResponse.json(
      {
        success: false,
        error: "This purchase order exceeds your spend limit and must be placed by an approver",
      },
      { status: 403 },
    );
  }

  if (action === "order") {
    try {
      const order = await placeGovernedPurchaseOrder({
        purchaseOrderId: po.id,
        deliverySiteId: parsed.data.deliverySiteId,
        companyId: ctx.companyId,
        actorId: ctx.userId,
      });
      return NextResponse.json({
        success: true,
        data: {
          order,
          message:
            "Approved PO placed through governed checkout; payment and any configured ERP validation remain authoritative states.",
        },
      });
    } catch (error) {
      return failure(error, "Unable to place purchase order");
    }
  }

  try {
    const updated = await transitionGovernedPurchaseOrder({
      purchaseOrderId: po.id,
      companyId: ctx.companyId,
      actorId: ctx.userId,
      action,
    });
    return NextResponse.json({ success: true, data: updated });
  } catch (error) {
    return failure(error, "Unable to transition purchase order");
  }
}
