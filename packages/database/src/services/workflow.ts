import {
  db,
  AuditAction,
  Prisma,
  type RFQStatus,
  type ReturnStatus,
} from "../index";
import { lockSellerCommercialRows, lockUserCommerceRows } from "./checkout-invariants";
import { issueCreditNotesForRefund } from "./credit-notes";
import { capturedAmount, recoverSellerRefund } from "./refund-recovery";

// ─── RFQs (admin oversight) ───────────────────────────────────────────────────

export interface AdminRFQFilters {
  page: number;
  limit: number;
  status?: RFQStatus;
  search?: string;
}

export async function getAdminRFQs(filters: AdminRFQFilters) {
  const where: Prisma.RFQRequestWhereInput = {
    ...(filters.status ? { status: filters.status } : {}),
    ...(filters.search
      ? {
          OR: [
            { rfqNumber: { contains: filters.search, mode: "insensitive" } },
            { company: { nameEn: { contains: filters.search, mode: "insensitive" } } },
          ],
        }
      : {}),
  };

  const [rfqs, total, statusCounts] = await Promise.all([
    db.rFQRequest.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (filters.page - 1) * filters.limit,
      take: filters.limit,
      include: {
        company: { select: { nameEn: true } },
        seller: { select: { businessNameEn: true } },
        invitations: { select: { sellerId: true } },
        quotes: {
          where: { status: { not: "DRAFT" } },
          select: { id: true, status: true, total: true, currency: true },
        },
        items: { select: { id: true, nameEn: true, quantity: true, unitQuoted: true } },
        _count: { select: { messages: true } },
      },
    }),
    db.rFQRequest.count({ where }),
    db.rFQRequest.groupBy({ by: ["status"], _count: { _all: true } }),
  ]);

  // RFQRequest.buyerId has no relation — resolve buyer identities in one query.
  const buyerIds = [...new Set(rfqs.map((r) => r.buyerId))];
  const buyers = await db.user.findMany({
    where: { id: { in: buyerIds } },
    select: { id: true, firstName: true, lastName: true, email: true },
  });
  const buyerMap = new Map(buyers.map((b) => [b.id, b]));

  return {
    rfqs: rfqs.map((r) => ({ ...r, buyer: buyerMap.get(r.buyerId) ?? null })),
    total,
    statusCounts,
  };
}

// ─── RETURNS / DISPUTES ───────────────────────────────────────────────────────

export interface AdminReturnFilters {
  page: number;
  limit: number;
  status?: ReturnStatus;
}

export async function getAdminReturns(filters: AdminReturnFilters) {
  const where: Prisma.ReturnRequestWhereInput = {
    ...(filters.status ? { status: filters.status } : {}),
  };

  const [returns, total, statusCounts] = await Promise.all([
    db.returnRequest.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (filters.page - 1) * filters.limit,
      take: filters.limit,
      include: {
        order: {
          select: {
            id: true,
            orderNumber: true,
            total: true,
            currency: true,
            user: { select: { firstName: true, lastName: true, email: true } },
          },
        },
        seller: { select: { businessNameEn: true } },
      },
    }),
    db.returnRequest.count({ where }),
    db.returnRequest.groupBy({ by: ["status"], _count: { _all: true } }),
  ]);

  return { returns, total, statusCounts };
}

const RETURN_TRANSITIONS: Record<ReturnStatus, ReturnStatus[]> = {
  REQUESTED: ["APPROVED", "REJECTED"],
  APPROVED: ["IN_TRANSIT", "RECEIVED", "REFUNDED"],
  REJECTED: [],
  IN_TRANSIT: ["RECEIVED"],
  RECEIVED: ["REFUNDED"],
  REFUNDED: [],
};

/**
 * Once completed refunds give back everything the buyer paid, the order is
 * REFUNDED. Nothing on it can be settled after that, so a receivable against a
 * seller who was never paid for it recovers nothing and is closed.
 */
async function closeFullyRefundedOrder(tx: Prisma.TransactionClient, orderId: string, completedAt: Date) {
  const order = await tx.order.findUniqueOrThrow({
    where: { id: orderId },
    select: {
      paymentStatus: true,
      total: true,
      payments: { select: { status: true, amount: true } },
      refunds: { where: { status: "COMPLETED" }, select: { amount: true } },
      payoutItems: { select: { payout: { select: { sellerId: true } } } },
    },
  });
  const captured = capturedAmount(order);
  const refunded = order.refunds.reduce((sum, row) => sum.add(row.amount), new Prisma.Decimal(0));
  if (captured.lte(0) || refunded.lt(captured)) return;
  await tx.order.update({ where: { id: orderId }, data: { paymentStatus: "REFUNDED" } });
  await tx.sellerFinancialAdjustment.updateMany({
    where: {
      orderId,
      status: "OPEN",
      sellerId: { notIn: order.payoutItems.map((item) => item.payout.sellerId) },
    },
    data: { status: "APPLIED", appliedAt: completedAt },
  });
}

/**
 * Advance a return/dispute with an audit entry. Moving to REFUNDED also
 * records a completed Refund and atomically reverses unsettled settlement value.
 */
export async function setReturnStatus(opts: {
  returnId: string;
  status: ReturnStatus;
  actorId: string;
  resolution?: string;
  refundAmount?: number;
  /** Immutable provider/bank evidence that buyer funds actually moved. */
  refundReference?: string;
}) {
  return db.$transaction(async (tx) => {
    await lockUserCommerceRows(tx, [opts.actorId]);
    // Serialize transitions for this return. Without this lock, two REFUNDED
    // requests can both observe RECEIVED and create two financial records.
    await tx.$executeRaw(
      Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${`return-transition:${opts.returnId}`}))`,
    );

    const target = await tx.returnRequest.findUnique({
      where: { id: opts.returnId },
      select: {
        id: true,
        status: true,
        orderId: true,
        sellerId: true,
        refundAmount: true,
        items: {
          select: { orderItemId: true, quantity: true, netAmount: true, vatAmount: true, grossAmount: true },
        },
        order: {
          select: {
            total: true,
            currency: true,
            items: { select: { sellerId: true, total: true, vatAmount: true } },
          },
        },
      },
    });
    if (!target) throw new Error("Return request not found");
    await lockSellerCommercialRows(tx, [target.sellerId]);
    const actor = await tx.user.findUnique({
      where: { id: opts.actorId },
      include: { sellerMemberships: { include: { seller: { select: { status: true, deletedAt: true } } } }, sellerProfile: { select: { id: true, status: true, deletedAt: true } } },
    });
    const platformAdmin = actor && ["ADMIN", "SUPER_ADMIN"].includes(actor.role);
    const membership = actor?.sellerMemberships[0];
    const sellerId = actor?.sellerProfile?.id ?? membership?.sellerId;
    const activeSellerActor = actor && ["SELLER_OWNER", "SELLER_STAFF"].includes(actor.role)
      && sellerId === target.sellerId && (actor.role === "SELLER_OWNER"
        ? actor.sellerProfile?.status === "ACTIVE" && !actor.sellerProfile.deletedAt
        : membership?.isActive && membership.seller.status === "ACTIVE" && !membership.seller.deletedAt
          && (membership.permissions.includes("*") || membership.permissions.includes("returns.manage")));
    if (!actor || actor.status !== "ACTIVE" || actor.deletedAt || (!platformAdmin && !activeSellerActor)) {
      throw new Error("Current return-management authority is required");
    }
    if (!RETURN_TRANSITIONS[target.status].includes(opts.status)) {
      throw new Error(`Cannot move a ${target.status.toLowerCase()} return to ${opts.status.toLowerCase()}`);
    }
    const refundReference = opts.refundReference?.trim();
    if (opts.status === "REFUNDED" && !refundReference) {
      throw new Error("Completed refunds require a gateway or bank refund reference");
    }

    const sellerMaximum = target.order.items
      .filter((item) => item.sellerId === target.sellerId)
      .reduce((sum, item) => sum.plus(item.total), new Prisma.Decimal(0)).toNumber();
    // Customer-created returns persist the exact selected line/quantity value in
    // refundAmount. Legacy/admin-created returns without a preset retain the
    // seller-line ceiling. Stored legacy values are not authority to exceed
    // that ceiling. Reject malformed presets rather than silently changing the
    // amount represented by the supplied bank/provider evidence.
    const authorizedMaximum = target.refundAmount === null ? sellerMaximum : Number(target.refundAmount);
    const refundAmount = opts.refundAmount ?? authorizedMaximum;
    if (opts.status === "REFUNDED" && (
      !Number.isFinite(sellerMaximum) || sellerMaximum <= 0 ||
      !Number.isFinite(authorizedMaximum) || authorizedMaximum <= 0 ||
      !Number.isFinite(refundAmount) || refundAmount <= 0
    )) {
      throw new Error("A positive refund amount is required to refund a return");
    }
    if (opts.status === "REFUNDED" && (authorizedMaximum > sellerMaximum || refundAmount > authorizedMaximum)) {
      throw new Error("Refund amount cannot exceed the selected return quantity");
    }
    if (
      opts.status === "REFUNDED" &&
      target.items.length > 0 &&
      Math.round(refundAmount * 100) !== Math.round(authorizedMaximum * 100)
    ) {
      throw new Error("An itemized return must refund the exact selected line quantities");
    }

    const ret = await tx.returnRequest.update({
      where: { id: opts.returnId },
      data: {
        status: opts.status,
        ...(opts.resolution ? { resolution: opts.resolution } : {}),
        ...(opts.status === "REFUNDED" ? { refundAmount } : {}),
      },
    });
    await tx.auditLog.create({
      data: {
        actorId: opts.actorId,
        sellerId: target.sellerId,
        entityType: "ReturnRequest",
        entityId: opts.returnId,
        action:
          opts.status === "APPROVED"
            ? AuditAction.APPROVE
            : opts.status === "REJECTED"
              ? AuditAction.REJECT
              : AuditAction.STATUS_CHANGE,
        before: { status: target.status },
        after: {
          status: opts.status,
          ...(opts.resolution ? { resolution: opts.resolution } : {}),
          ...(opts.status === "REFUNDED" ? { refundAmount } : {}),
        },
      },
    });
    if (opts.status === "REFUNDED") {
      // Order money first, then seller money: two sellers' returns on one order
      // must see each other's refunds before deciding the order is refunded.
      await tx.$executeRaw(
        Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${`order-payment:${target.orderId}`}))`,
      );
      await tx.$executeRaw(
        Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${`seller-finance:${target.sellerId}`}))`,
      );
      const completedAt = new Date();
      const exactNet = target.items.reduce((sum, item) => sum + Number(item.netAmount), 0);
      const exactVat = target.items.reduce((sum, item) => sum + Number(item.vatAmount), 0);
      const sellerVat = target.order.items
        .filter((item) => item.sellerId === target.sellerId)
        .reduce((sum, item) => sum + Number(item.vatAmount), 0);
      const sellerNet = target.order.items
        .filter((item) => item.sellerId === target.sellerId)
        .reduce((sum, item) => sum + Number(item.total) - Number(item.vatAmount), 0);
      const refundVatAmount = Number((target.items.length > 0
        ? exactVat
        : sellerMaximum > 0 ? sellerVat * refundAmount / sellerMaximum : 0).toFixed(2));
      const refundNetAmount = Number((target.items.length > 0
        ? exactNet
        : refundAmount - refundVatAmount).toFixed(2));
      const refund = await tx.refund.create({
        data: {
          orderId: target.orderId,
          returnRequestId: target.id,
          amount: refundAmount,
          netAmount: refundNetAmount,
          vatAmount: refundVatAmount,
          reason: opts.resolution ?? `Seller return ${target.id} refunded`,
          status: "COMPLETED",
          processedAt: completedAt,
          gatewayRef: refundReference,
        },
      });
      const commissions = await tx.commission.findMany({
        where: { orderId: target.orderId, sellerId: target.sellerId }, select: { amount: true, rate: true },
      });
      const positiveCommission = commissions.reduce((sum, row) => sum + Math.max(0, Number(row.amount)), 0);
      const reversedCommission = commissions.reduce((sum, row) => sum + Math.max(0, -Number(row.amount)), 0);
      const commercialRatio = target.items.length > 0
        ? (sellerNet > 0 ? refundNetAmount / sellerNet : 0)
        : (sellerMaximum > 0 ? refundAmount / sellerMaximum : 0);
      // The refund that takes back the last of this seller's merchandise takes
      // back all the commission left. Pro-rata slices rounded one by one can
      // fall a cent short, and settlement then holds the seller on a negative
      // line.
      const refundedToDate = await tx.refund.aggregate({
        where: { orderId: target.orderId, status: "COMPLETED", returnRequest: { sellerId: target.sellerId } },
        _sum: { amount: true },
      });
      const fullyRefunded = Math.round(Number(refundedToDate._sum.amount ?? 0) * 100) >= Math.round(sellerMaximum * 100);
      const commissionLeft = Math.max(0, positiveCommission - reversedCommission);
      const reversal = Number((fullyRefunded
        ? commissionLeft
        : Math.min(commissionLeft, positiveCommission * commercialRatio)
      ).toFixed(2));
      if (reversal > 0) await tx.commission.create({ data: {
        orderId: target.orderId,
        sellerId: target.sellerId,
        amount: -reversal,
        rate: commissions.find((row) => Number(row.amount) > 0)?.rate ?? 0,
        currency: target.order.currency,
      } });

      await recoverSellerRefund(tx, {
        sellerId: target.sellerId,
        orderId: target.orderId,
        refundId: refund.id,
        refundGross: refundAmount,
        commissionReversal: reversal,
        currency: target.order.currency,
        refundReference: refundReference!,
        actorId: opts.actorId,
        completedAt,
      });
      await closeFullyRefundedOrder(tx, target.orderId, completedAt);
      await issueCreditNotesForRefund(tx, refund.id);
    }
    return ret;
  });
}

// ─── SUPPORT ──────────────────────────────────────────────────────────────────

export async function getSupportTicket(id: string) {
  return db.supportTicket.findUnique({
    where: { id },
    include: {
      user: { select: { id: true, firstName: true, lastName: true, email: true, role: true } },
      replies: {
        orderBy: { createdAt: "asc" },
        select: {
          id: true,
          authorRole: true,
          body: true,
          createdAt: true,
          author: { select: { firstName: true, lastName: true } },
        },
      },
    },
  });
}
