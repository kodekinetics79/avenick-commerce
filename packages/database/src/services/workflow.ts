import {
  db,
  AuditAction,
  Prisma,
  type RFQStatus,
  type ReturnStatus,
} from "../index";
import {
  inventoryStockIdentityWhere,
  lockInventoryStockRows,
  lockSellerCommercialRows,
  lockUserCommerceRows,
} from "./checkout-invariants";
import { sellerCommittedOrderWhere } from "./seller-receivables";
import { reconcileCreditNotes } from "./zatca-issuance";
import { sendIssued } from "./zatca-submission";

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
        _count: { select: { items: true } },
      },
    }),
    db.returnRequest.count({ where }),
    db.returnRequest.groupBy({ by: ["status"], _count: { _all: true } }),
  ]);

  return { returns, total, statusCounts };
}

/**
 * The goods side of a refunded return: put resaleable units back into stock, mark
 * the lines that are now wholly returned, and close the order once every line is.
 * A partial return leaves the line and the order as they were.
 */
async function applyReturnToOrder(
  tx: Prisma.TransactionClient,
  opts: {
    returnId: string;
    returnNumber: string;
    orderId: string;
    sellerId: string;
    actorId: string;
    items: Array<{ orderItemId: string; quantity: number }>;
    /** False unless whoever received the goods said they can be sold again. */
    restockable: boolean;
  },
) {
  // Sellers of one order hold different locks, and each must see the other's
  // RETURNED lines. Not FOR UPDATE: the refund insert already holds the FK lock.
  await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${`order-return:${opts.orderId}`}))`);
  const order = await tx.order.findUniqueOrThrow({
    where: { id: opts.orderId },
    select: {
      orderNumber: true,
      paymentStatus: true,
      items: {
        where: { status: { not: "CANCELLED" } },
        select: { id: true, sellerId: true, productId: true, variantId: true, quantity: true, total: true, status: true },
      },
    },
  });
  const [returned, refunded] = await Promise.all([
    tx.returnRequestItem.groupBy({
      by: ["orderItemId"],
      where: { returnRequest: { orderId: opts.orderId, status: "REFUNDED" } },
      _sum: { quantity: true },
    }),
    tx.refund.aggregate({
      where: { orderId: opts.orderId, status: "COMPLETED", returnRequest: { sellerId: opts.sellerId } },
      _sum: { amount: true },
    }),
  ]);
  const returnedQuantity = new Map(returned.map((row) => [row.orderItemId, row._sum.quantity ?? 0]));
  const sellerLines = order.items.filter((item) => item.sellerId === opts.sellerId);
  const sellerTotal = sellerLines.reduce((sum, item) => sum.add(item.total), new Prisma.Decimal(0));
  const allRefunded = (refunded._sum.amount ?? new Prisma.Decimal(0)).gte(sellerTotal);

  // An itemised return names the units that came back. A return without lines
  // only says so when it completes the refund of everything the seller sold.
  const restock = !opts.restockable
    ? []
    : opts.items.length > 0
    ? opts.items
    : allRefunded
      ? sellerLines.map((line) => ({ orderItemId: line.id, quantity: line.quantity - (returnedQuantity.get(line.id) ?? 0) }))
      : [];
  await restockReturnedUnits(tx, {
    reference: order.orderNumber,
    notes: `Return ${opts.returnNumber} refunded — resaleable goods restocked`,
    actorId: opts.actorId,
    units: restock.flatMap(({ orderItemId, quantity }) => {
      const line = sellerLines.find((item) => item.id === orderItemId);
      return line && quantity > 0 ? [{ productId: line.productId, variantId: line.variantId, quantity }] : [];
    }),
  });

  const returnedLineIds = sellerLines
    .filter((line) => allRefunded || (returnedQuantity.get(line.id) ?? 0) >= line.quantity)
    .map((line) => line.id);
  if (returnedLineIds.length === 0) return;
  await tx.orderItem.updateMany({ where: { id: { in: returnedLineIds } }, data: { status: "RETURNED" } });
  if (!order.items.every((item) => item.status === "RETURNED" || returnedLineIds.includes(item.id))) return;

  await tx.order.update({
    where: { id: opts.orderId },
    data: {
      status: "RETURNED",
      ...(order.paymentStatus === "PAID" || order.paymentStatus === "PARTIALLY_PAID"
        ? { paymentStatus: "REFUNDED" }
        : {}),
    },
  });
  await tx.orderStatusHistory.create({
    data: { orderId: opts.orderId, status: "RETURNED", actorId: opts.actorId, message: "All items returned and refunded" },
  });
  // Nothing on this order is left to settle, so a receivable booked against
  // money that was never committed (earlier releases did) has been netted.
  for (const sellerId of new Set(order.items.map((item) => item.sellerId))) {
    const committed = await tx.order.count({ where: { id: opts.orderId, ...sellerCommittedOrderWhere(sellerId) } });
    if (committed === 0) {
      await tx.sellerFinancialAdjustment.updateMany({
        where: { orderId: opts.orderId, sellerId, status: "OPEN" },
        data: { status: "APPLIED", appliedAt: new Date() },
      });
    }
  }
}

/** Return units to the stock row they were shipped from, with an inventory movement. */
async function restockReturnedUnits(
  tx: Prisma.TransactionClient,
  opts: {
    reference: string;
    notes: string;
    actorId: string;
    units: Array<{ productId: string; variantId: string | null; quantity: number }>;
  },
) {
  if (opts.units.length === 0) return;
  const rows = await tx.inventoryStock.findMany({
    where: { OR: opts.units.map((unit) => inventoryStockIdentityWhere(unit.productId, unit.variantId)) },
    orderBy: { id: "asc" },
    select: { id: true, productId: true, variantId: true },
  });
  // The same fence every stock writer takes.
  await lockInventoryStockRows(tx, rows.map((row) => row.id));
  for (const unit of opts.units) {
    const stockIds = rows
      .filter((row) => row.productId === unit.productId && row.variantId === unit.variantId)
      .map((row) => row.id);
    // Not stock-tracked: there is no quantity to put the units back into.
    if (stockIds.length === 0) continue;
    const shipped = await tx.inventoryMovement.findFirst({
      where: { stockId: { in: stockIds }, type: "OUT", reference: opts.reference },
      orderBy: { createdAt: "desc" },
      select: { stockId: true },
    });
    const stockId = shipped?.stockId ?? stockIds[0]!;
    await tx.inventoryStock.update({ where: { id: stockId }, data: { qty: { increment: unit.quantity } } });
    await tx.inventoryMovement.create({
      data: {
        stockId,
        type: "IN",
        qty: unit.quantity,
        reference: opts.reference,
        notes: opts.notes,
        createdBy: opts.actorId,
      },
    });
  }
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
  /** Only with RECEIVED: the returned goods can be sold again. */
  resaleable?: boolean;
}) {
  if (opts.resaleable && opts.status !== "RECEIVED") {
    throw new Error("Goods can only be marked resaleable when they are marked received");
  }
  const updated = await db.$transaction(async (tx) => {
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
        resaleable: true,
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
    // A refund states that money left the platform, so only the platform can
    // record it. A seller's part ends at "goods received".
    if (opts.status === "REFUNDED" && !platformAdmin) {
      throw new Error("Only a platform administrator can confirm a refund");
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
        ...(opts.status === "RECEIVED" ? { resaleable: opts.resaleable === true } : {}),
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
          ...(opts.status === "RECEIVED" ? { resaleable: ret.resaleable } : {}),
        },
      },
    });
    if (opts.status === "REFUNDED") {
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
      const reversal = Number(Math.min(
        Math.max(0, positiveCommission - reversedCommission),
        positiveCommission * commercialRatio,
      ).toFixed(2));
      if (reversal > 0) await tx.commission.create({ data: {
        orderId: target.orderId,
        sellerId: target.sellerId,
        amount: -reversal,
        rate: commissions.find((row) => Number(row.amount) > 0)?.rate ?? 0,
        currency: target.order.currency,
      } });

      const payoutItems = await tx.sellerPayoutItem.findMany({
        where: {
          orderId: target.orderId,
          // FAILED payouts are retried for their stored amount, so they give back too.
          // A PROCESSING amount is already with the bank: its share becomes a debt.
          payout: { sellerId: target.sellerId, status: { in: ["PENDING", "FAILED"] } },
        },
        include: { payout: { select: { id: true, amount: true } } },
        orderBy: { id: "asc" },
      });
      // A payout can be smaller than its lines (receivables netted out of it),
      // so what it can still give back is its own amount, not the line's.
      const payoutLeft = new Map(payoutItems.map((item) => [item.payout.id, Number(item.payout.amount)]));
      let remainingGross = refundAmount;
      let remainingCommission = reversal;
      let nettedFromUnpaidPayouts = 0;
      for (const item of payoutItems) {
        if (remainingGross <= 0) break;
        const grossReduction = Math.min(remainingGross, Number(item.amount));
        const commissionReduction = Math.min(remainingCommission, Number(item.commission));
        const payoutReduction = Number(Math.max(0, grossReduction - commissionReduction).toFixed(2));
        await tx.sellerPayoutItem.update({ where: { id: item.id }, data: {
          amount: Number((Number(item.amount) - grossReduction).toFixed(2)),
          commission: Number((Number(item.commission) - commissionReduction).toFixed(2)),
          net: Number(Math.max(0, Number(item.net) - payoutReduction).toFixed(2)),
        } });
        const left = payoutLeft.get(item.payout.id)!;
        const recovered = Math.min(left, payoutReduction);
        payoutLeft.set(item.payout.id, Number((left - recovered).toFixed(2)));
        await tx.sellerPayout.update({ where: { id: item.payout.id }, data: {
          amount: { decrement: recovered },
        } });
        remainingGross = Number((remainingGross - grossReduction).toFixed(2));
        remainingCommission = Number((remainingCommission - commissionReduction).toFixed(2));
        nettedFromUnpaidPayouts = Number((nettedFromUnpaidPayouts + recovered).toFixed(2));
      }
      const sellerClawback = Number(Math.max(0, refundAmount - reversal - nettedFromUnpaidPayouts).toFixed(2));
      // An order whose money was never committed owes nothing back: settlement
      // nets this refund in the order's own line.
      const committed = sellerClawback > 0 && await tx.order.count({
        where: { id: target.orderId, ...sellerCommittedOrderWhere(target.sellerId) },
      }) > 0;
      if (committed) {
        await tx.sellerFinancialAdjustment.create({ data: {
          sellerId: target.sellerId,
          orderId: target.orderId,
          refundId: refund.id,
          amount: -sellerClawback,
          currency: target.order.currency,
          status: "OPEN",
          reason: `Completed refund ${refundReference} was not recoverable from an unpaid payout`,
        } });
      }
      await applyReturnToOrder(tx, {
        returnId: target.id,
        returnNumber: ret.returnNumber,
        orderId: target.orderId,
        sellerId: target.sellerId,
        actorId: opts.actorId,
        items: target.items,
        restockable: target.resaleable,
      });
    }
    return ret;
  });
  // After the commit: a refund of an invoiced order needs a credit note. It does not throw.
  if (opts.status === "REFUNDED") await sendIssued(await reconcileCreditNotes(updated.orderId));
  return updated;
}

// ─── SUPPORT ──────────────────────────────────────────────────────────────────

export async function getSupportTicket(id: string) {
  return db.supportTicket.findUnique({
    where: { id },
    include: {
      user: { select: { id: true, firstName: true, lastName: true, email: true, role: true } },
      seller: { select: { businessNameEn: true, businessNameAr: true } },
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
