import { NextResponse } from "next/server";
import { countSellerActionableRfqInvitations, db, getSellerDashboard } from "@avenick/database";
import { getServerSellerContext, sellerHasPermission } from "@/lib/seller-server";
import { sellerDashboardProfile } from "@/lib/seller-dashboard-profile";
import { scopeSellerDashboard } from "@/lib/seller-dashboard-scope";

export async function GET() {
  try {
    const ctx = await getServerSellerContext();
    if (!ctx) return NextResponse.json({ success: false, error: "Seller account required" }, { status: 401 });
    if (!sellerHasPermission(ctx, "dashboard.view")) {
      return NextResponse.json({ success: false, error: "Dashboard permission required" }, { status: 403 });
    }

    // The RFQ figure is `dashboard.rfqCount`: getSellerDashboard counts with
    // the rfq service's inbox predicate, the one getRFQsForSeller lists with.
    // This route used to add a second `pendingRfqCount` ("assigned to me AND
    // still SUBMITTED"), which is empty by construction — submitQuote is the
    // only writer of RFQRequest.sellerId and it sets QUOTED in the same
    // update — so two RFQ numbers that could never agree left the payload.
    const [dashboard, expiringDocs, rfqCount] = await Promise.all([
      getSellerDashboard(ctx.seller.id),
      db.sellerDocument.count({
        where: {
          sellerId: ctx.seller.id,
          // Match the dashboard/document center: rejected and superseded
          // history is not actionable, and expiry at now is already expired.
          status: { in: ["APPROVED", "EXPIRED", "PENDING_REVIEW"] },
          expiryDate: { gt: new Date(), lte: new Date(Date.now() + 30 * 86_400_000) },
        },
      }),
      countSellerActionableRfqInvitations(ctx.seller.id),
    ]);
    return NextResponse.json({
      success: true,
      data: {
        seller: sellerDashboardProfile(ctx.seller),
        dashboard: { ...scopeSellerDashboard(dashboard, ctx), rfqCount },
        expiringDocs,
      },
    });
  } catch {
    return NextResponse.json({ success: false, error: "Failed" }, { status: 500 });
  }
}
