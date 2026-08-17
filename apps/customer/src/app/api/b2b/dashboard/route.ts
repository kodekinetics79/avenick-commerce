import { NextResponse } from "next/server";
import { db } from "@avenick/database";
import { resolveServerB2BAccess } from "@/lib/b2b-server";
import { toDashboardReorderItem } from "@/lib/b2b-dashboard-contract";
import { b2bAccessHttpStatus, b2bDashboardCapabilities } from "@/lib/b2b-access";

export const dynamic = "force-dynamic";

export async function GET() {
  const access = await resolveServerB2BAccess();
  if (!access.ok) {
    const status = b2bAccessHttpStatus(access.reason);
    return NextResponse.json({ success: false, error: access.reason }, { status });
  }
  const ctx = access.context;
  const { canApprove, canViewCompanyFinancials } = b2bDashboardCapabilities(ctx.member.role);
  const spendScope = canViewCompanyFinancials
    ? { companyId: ctx.companyId, paymentStatus: "PAID" as const }
    : { companyId: ctx.companyId, userId: ctx.userId, paymentStatus: "PAID" as const };

  const [company, spendAgg, pendingApprovals, openRFQs, recentOrders, reorderItems, ownOrderCount] = await Promise.all([
    db.company.findUnique({
      where: { id: ctx.companyId },
      select: {
        nameEn: true,
        nameAr: true,
        creditLimit: true,
        _count: {
          select: {
            members: { where: { isActive: true, user: { status: "ACTIVE", deletedAt: null } } },
          },
        },
      },
    }),
    db.order.aggregate({
      where: spendScope,
      _sum: { total: true },
    }),
    canApprove
      ? db.purchaseOrder.count({ where: { companyId: ctx.companyId, status: "PENDING_APPROVAL" } })
      : Promise.resolve(0),
    db.rFQRequest.count({
      where: {
        companyId: ctx.companyId,
        status: { in: ["SUBMITTED", "UNDER_REVIEW", "QUOTED", "NEGOTIATING"] },
      },
    }),
    db.order.findMany({
      where: { companyId: ctx.companyId, userId: ctx.userId },
      orderBy: { createdAt: "desc" },
      take: 5,
      select: { id: true, orderNumber: true, total: true, currency: true, createdAt: true },
    }),
    db.orderItem.findMany({
      where: { order: { companyId: ctx.companyId, userId: ctx.userId, paymentStatus: "PAID" } },
      orderBy: { id: "desc" },
      take: 4,
      distinct: ["productId"],
      select: {
        id: true,
        nameEn: true,
        nameAr: true,
        quantity: true,
        sku: true,
        product: {
          select: {
            slug: true,
            status: true,
          },
        },
      },
    }),
    db.order.count({ where: { companyId: ctx.companyId, userId: ctx.userId } }),
  ]);

  if (!company) {
    return NextResponse.json({ success: false, error: "Company not found" }, { status: 404 });
  }

  return NextResponse.json({
    success: true,
    data: {
      company: {
        nameEn: company.nameEn,
        nameAr: company.nameAr,
        activeMemberCount: company._count.members,
      },
      lifetimeSpend: Number(spendAgg._sum.total ?? 0),
      spendScope: canViewCompanyFinancials ? "COMPANY" : "PERSONAL",
      creditLimit: canViewCompanyFinancials && company.creditLimit !== null ? Number(company.creditLimit) : null,
      pendingApprovals,
      openRFQs,
      recentOrders,
      reorderItems: reorderItems.map(toDashboardReorderItem),
      ownOrderCount,
      capabilities: { canApprove, canViewCompanyFinancials },
    },
  });
}
