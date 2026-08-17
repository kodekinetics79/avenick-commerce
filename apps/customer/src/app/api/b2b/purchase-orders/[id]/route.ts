import { NextResponse } from "next/server";
import { db } from "@avenick/database";
import { z } from "zod";
import { getServerB2BContext, B2B_APPROVER_ROLES } from "@/lib/b2b-server";

export const dynamic = "force-dynamic";

const TransitionSchema = z.object({
  action: z.enum(["approve", "reject", "order", "cancel"]),
});

export async function PATCH(request: Request, { params }: { params: { id: string } }) {
  const ctx = await getServerB2BContext();
  if (!ctx) {
    return NextResponse.json({ success: false, error: "Company account required" }, { status: 401 });
  }

  const parsed = TransitionSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ success: false, error: "Invalid transition" }, { status: 400 });
  }

  // An approved PO does not yet carry authoritative line items, supplier,
  // delivery-address, pricing, and tax inputs. Do not create an unsupported
  // commercial order or invoice until that contract exists.
  if (parsed.data.action === "order") {
    return NextResponse.json(
      { success: false, error: "Purchase-order conversion is not available yet" },
      { status: 409 },
    );
  }

  const po = await db.purchaseOrder.findUnique({ where: { id: params.id } });
  if (!po || po.companyId !== ctx.companyId) {
    return NextResponse.json({ success: false, error: "Purchase order not found" }, { status: 404 });
  }

  const isApprover = B2B_APPROVER_ROLES.includes(ctx.member.role);
  const isRequester = po.requesterId === ctx.userId;

  // Approve/reject require an approver. Cancellation is also company-scoped,
  // so only an approver or the requester may cancel the PO.
  const action = parsed.data.action;
  if (["approve", "reject"].includes(action) && !isApprover) {
    return NextResponse.json({ success: false, error: "Approver role required" }, { status: 403 });
  }
  if (action === "cancel" && !isApprover && !isRequester) {
    return NextResponse.json(
      { success: false, error: "Only an approver or the PO requester can do this" },
      { status: 403 },
    );
  }
  // An approver may not approve their own PO (segregation of duties).
  if (action === "approve" && isRequester && !ctx.member.role.includes("ADMIN")) {
    return NextResponse.json(
      { success: false, error: "You can't approve your own purchase order" },
      { status: 403 },
    );
  }

  const allowed: Record<typeof parsed.data.action, string[]> = {
    approve: ["PENDING_APPROVAL"],
    reject: ["PENDING_APPROVAL"],
    cancel: ["DRAFT", "PENDING_APPROVAL", "APPROVED"],
  };
  if (!allowed[parsed.data.action].includes(po.status)) {
    return NextResponse.json({ success: false, error: "Transition is not allowed" }, { status: 409 });
  }

  const status = {
    approve: "APPROVED",
    reject: "REJECTED",
    cancel: "CANCELLED",
  }[parsed.data.action] as "APPROVED" | "REJECTED" | "CANCELLED";
  const updated = await db.purchaseOrder.update({
    where: { id: po.id },
    data: {
      status,
      ...(parsed.data.action === "approve" ? { approverId: ctx.userId } : {}),
      ...(parsed.data.action === "reject" ? { rejectionReason: "Rejected by approver" } : {}),
    },
  });
  return NextResponse.json({ success: true, data: updated });
}
