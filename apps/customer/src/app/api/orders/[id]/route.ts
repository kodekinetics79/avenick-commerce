import { hasDurableCustomerSession } from "@/lib/durable-session";
import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth-instance";
import { bankTransferDeadline, db } from "@avenick/database";
import { log } from "@avenick/observability";
import { getServerB2BContext } from "@/lib/b2b-server";
import { readableOrderScope } from "@/lib/order-access";

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await auth();
    if (!session?.user?.id || !(await hasDurableCustomerSession(session)))
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });

    const { id } = await params;
    // The company id comes only from a durable, active membership. A request
    // cannot nominate a company in the URL and gain access to its ledger.
    const company = await getServerB2BContext();
    const order = await db.order.findFirst({
      where: { id, ...readableOrderScope(session.user.id, company?.companyId) },
      include: {
        items: true,
        statusHistory: { orderBy: { createdAt: "asc" } },
        company: { select: { paymentTerms: true } },
        taxInvoices: {
          where: { issuedAt: { not: null }, submissionStatus: { not: "REJECTED" } },
          select: {
            id: true,
            invoiceNo: true,
            sellerId: true,
            submissionStatus: true,
            creditNotes: { select: { id: true, creditNoteNo: true, totalAmount: true, issuedAt: true } },
          },
        },
      },
    });

    if (!order)
      return NextResponse.json({ success: false, error: "Order not found" }, { status: 404 });
    // Only a wholly unpaid bank-transfer order can lapse; the buyer is told when.
    const { company: buyer, ...data } = order;
    const paymentDueBy =
      order.status === "PENDING_PAYMENT" && order.paymentStatus === "UNPAID" && order.paymentMethod === "BANK_TRANSFER"
        ? bankTransferDeadline(order.createdAt, buyer?.paymentTerms ?? 0).toISOString()
        : null;
    return NextResponse.json({ success: true, data: { ...data, paymentDueBy } });
  } catch (error) {
    log.error("orders.get failed", error, { path: "/api/orders/[id]" });
    return NextResponse.json({ success: false, error: "Failed to load order" }, { status: 500 });
  }
}
