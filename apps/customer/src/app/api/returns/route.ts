import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth-instance";
import { hasDurableCustomerSession } from "@/lib/durable-session";
import { createCustomerReturnRequests, db } from "@avenick/database";
import { log } from "@avenick/observability";
import { getServerB2BContext } from "@/lib/b2b-server";
import { companyOrderScope, personalOrderScope } from "@/lib/order-access";
import { readJsonBodyLimited, requestBodyErrorStatus } from "@avenick/auth/rate-limit";

export async function GET(req: NextRequest) {
  try {
    const session = await auth();
    const userId = session?.user?.id;
    if (!userId || !(await hasDurableCustomerSession(session))) return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });

    const requestedScope = req.nextUrl.searchParams.get("scope") ?? "personal";
    if (requestedScope !== "personal" && requestedScope !== "company") {
      return NextResponse.json({ success: false, error: "Invalid return scope." }, { status: 400 });
    }
    const company = requestedScope === "company" ? await getServerB2BContext() : null;
    if (requestedScope === "company" && !company) {
      return NextResponse.json(
        { success: false, error: "An active company membership is required." },
        { status: 403 },
      );
    }
    const ownerScope = company
      ? companyOrderScope(company.companyId)
      : personalOrderScope(userId);

    const [deliveredOrders, myReturns] = await Promise.all([
      db.order.findMany({
        where: {
          ...ownerScope,
          // Per line, not per order: one seller's delivered lines are returnable
          // while another seller's are still on the way.
          status: { notIn: ["CANCELLED", "REFUNDED", "RETURNED"] },
          items: { some: { status: "DELIVERED" } },
        },
        orderBy: { createdAt: "desc" },
        take: 20,
        include: {
          items: { select: { id: true, nameEn: true, nameAr: true, quantity: true, sellerId: true, total: true, status: true } },
          returnRequests: {
            where: { status: { not: "REJECTED" } },
            select: { sellerId: true, items: { select: { orderItemId: true, quantity: true } } },
          },
        },
      }),
      db.returnRequest.findMany({
        where: { order: ownerScope },
        orderBy: { createdAt: "desc" },
        include: { order: { select: { orderNumber: true, total: true, currency: true } } },
      }),
    ]);

    // Eligibility uses the same per-line consumption as creation. Retain the
    // purchased quantity and expose the remaining amount separately for the UI.
    const eligibleOrders = deliveredOrders.flatMap((order) => {
      const claimed = new Map<string, number>();
      for (const request of order.returnRequests) {
        // Legacy unitemized requests authorize a seller-wide refund. Without
        // line quantities, conservatively retain that claim until rejected.
        const claimedItems = request.items.length ? request.items : order.items
          .filter((item) => item.sellerId === request.sellerId)
          .map((item) => ({ orderItemId: item.id, quantity: item.quantity }));
        for (const item of claimedItems) {
          claimed.set(item.orderItemId, (claimed.get(item.orderItemId) ?? 0) + item.quantity);
        }
      }
      const items = order.items
        .map((item) => ({ ...item, remainingQuantity: Math.max(0, item.quantity - (claimed.get(item.id) ?? 0)) }))
        .filter((item) => item.status === "DELIVERED" && item.remainingQuantity > 0);
      const { returnRequests: _claims, ...eligibleOrder } = order;
      return items.length ? [{ ...eligibleOrder, items }] : [];
    });

    // The seller's view of the goods' condition is not the buyer's to read.
    const ownReturns = myReturns.map(({ resaleable: _assessment, ...ret }) => ret);

    return NextResponse.json({ success: true, data: { eligibleOrders, myReturns: ownReturns } });
  } catch (error) {
    log.error("returns request failed", error, { path: "/api/returns" });
    return NextResponse.json({ success: false, error: "Failed to load returns" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await auth();
    const userId = session?.user?.id;
    if (!userId || !(await hasDurableCustomerSession(session))) return NextResponse.json({ success: false, error: "Sign in to request a return." }, { status: 401 });

    let body: unknown;
    try {
      body = await readJsonBodyLimited(req);
    } catch (error) {
      const status = requestBodyErrorStatus(error);
      if (status) {
        return NextResponse.json(
          { success: false, error: status === 413 ? "Request body is too large" : "Invalid JSON body" },
          { status },
        );
      }
      throw error;
    }
    const input = body && typeof body === "object" ? body as Record<string, unknown> : {};
    const orderId = String(input.orderId ?? "").trim();
    const reason = String(input.reason ?? "").trim();
    const notes = String(input.notes ?? "").trim();
    if (Array.isArray(input.items) && input.items.some((item) => !item || typeof item !== "object" || Array.isArray(item))) {
      return NextResponse.json({ success: false, error: "Select valid purchased items and quantities." }, { status: 400 });
    }
    const selections = Array.isArray(input.items)
      ? input.items.slice(0, 501).map((item: unknown) => {
          const value = item as { orderItemId?: unknown; quantity?: unknown };
          return { orderItemId: String(value.orderItemId ?? ""), quantity: Number(value.quantity) };
        })
      : [];

    if (Array.isArray(input.items) && input.items.length > 500) {
      return NextResponse.json({ success: false, error: "Too many return items." }, { status: 400 });
    }

    if (!orderId) return NextResponse.json({ success: false, error: "Order is required." }, { status: 400 });
    if (reason.length < 3) return NextResponse.json({ success: false, error: "Add a reason." }, { status: 400 });
    if (selections.length === 0) return NextResponse.json({ success: false, error: "Select at least one item." }, { status: 400 });

    const finalReason = notes ? `${reason} — ${notes}` : reason;
    const returnRequests = await createCustomerReturnRequests({ userId, orderId, reason: finalReason, selections });

    return NextResponse.json({
      success: true,
      data: returnRequests,
      // No review-time promise: nothing measures or enforces one.
      message: "Return request submitted. Track its review status on the returns page.",
    });
  } catch (error) {
    const code = error instanceof Error ? error.message : "";
    if (code === "RETURN_ORDER_NOT_FOUND") {
      return NextResponse.json({ success: false, error: "Order not found." }, { status: 404 });
    }
    if (code === "RETURN_ORDER_NOT_DELIVERED") {
      return NextResponse.json({ success: false, error: "Only delivered items can be returned." }, { status: 400 });
    }
    if (code === "RETURN_BUYER_AUTHORITY_REQUIRED") {
      return NextResponse.json(
        { success: false, error: "An active buyer account is required for this return." },
        { status: 403 },
      );
    }
    if (code === "RETURN_COMPANY_MEMBERSHIP_REQUIRED") {
      return NextResponse.json(
        { success: false, error: "An active company membership is required for this return." },
        { status: 403 },
      );
    }
    if (code === "RETURN_QUANTITY_ALREADY_RETURNED") {
      return NextResponse.json({
        success: false,
        code,
        error: "The selected quantity is no longer available to return. Refresh and select the remaining units.",
      }, { status: 409 });
    }
    if (["RETURN_ITEMS_REQUIRED", "RETURN_ITEMS_DUPLICATE", "RETURN_ITEM_NOT_FOUND", "RETURN_QUANTITY_INVALID", "RETURN_QUANTITY_EXCEEDS_PURCHASED"].includes(code)) {
      return NextResponse.json({ success: false, error: "Select valid purchased items and quantities." }, { status: 400 });
    }
    log.error("returns request failed", error, { path: "/api/returns" });
    return NextResponse.json({ success: false, error: "Failed to submit return request" }, { status: 500 });
  }
}
