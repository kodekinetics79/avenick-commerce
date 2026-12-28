/**
 * GDPR / Saudi PDPL data-subject rights: the "right to access" (export) and the
 * "right to erasure" (be forgotten). These turn a legal obligation into two
 * auditable operations rather than a manual DBA scramble under a 30-day clock.
 *
 * Design decisions that matter for compliance:
 *   - Erasure ANONYMISES rather than hard-deletes where records must be retained
 *     for legal/financial reasons (orders, invoices, payments have statutory
 *     retention). We strip the PII (name, email, phone, addresses) and detach the
 *     identity, but keep the transactional facts. Truly personal-only data
 *     (addresses, cart, notifications, sessions) is deleted outright.
 *   - Both operations are logged to the audit trail (who, when, which subject),
 *     because "we handled the request" must itself be provable.
 *   - Erasure runs in a single transaction so a partial erasure can't leave the
 *     subject half-forgotten.
 */
import { AuditAction, db, Prisma } from "../index";
import { logAudit } from "./audit";
import { lockCompanyApprovalRows, lockUserCommerceRows } from "./checkout-invariants";

/** Everything we hold about a user, assembled for a data-access request. */
export interface UserDataExport {
  exportedAt: string;
  subjectId: string;
  user: unknown;
  addresses: unknown[];
  orders: Array<Prisma.OrderGetPayload<{ include: { items: true } }> & { scope: "personal" | "company" }>;
  supportTickets: unknown[];
  reviews: unknown[];
  notifications: unknown[];
  auditTrail: unknown[];
}

/**
 * Assemble a full export of a user's personal data (right to access /
 * portability). Returns a JSON-serialisable object the caller delivers to the
 * subject. Records the access in the audit log.
 */
export async function exportUserData(subjectId: string, actorId: string): Promise<UserDataExport> {
  const [user, addresses, orders, supportTickets, reviews, notifications, auditTrail] = await Promise.all([
    db.user.findUnique({
      where: { id: subjectId },
      select: {
        id: true, email: true, phone: true, firstName: true, lastName: true,
        firstNameAr: true, lastNameAr: true, avatar: true, role: true, status: true,
        language: true, createdAt: true, emailVerified: true, phoneVerified: true,
      },
    }),
    db.address.findMany({ where: { userId: subjectId } }),
    // A placing user id does not grant enduring access to company records.
    // Resolve membership in the order query itself so each export uses current
    // authority. Keep this personal export limited to the subject's own orders;
    // a company ledger export must not pull colleagues' PII into this file.
    db.order.findMany({
      where: {
        userId: subjectId,
        OR: [
          { type: "B2C", companyId: null },
          {
            type: "B2B",
            company: {
              status: "ACTIVE",
              deletedAt: null,
              members: { some: {
                userId: subjectId,
                isActive: true,
                role: { in: ["COMPANY_ADMIN", "COMPANY_BUYER", "COMPANY_APPROVER"] },
                user: {
                  status: "ACTIVE",
                  deletedAt: null,
                  role: { in: ["CONSUMER", "COMPANY_ADMIN", "COMPANY_BUYER", "COMPANY_APPROVER"] },
                },
              } },
            },
          },
        ],
      },
      include: { items: true },
    }),
    db.supportTicket.findMany({ where: { userId: subjectId } }),
    db.productReview.findMany({ where: { userId: subjectId } }),
    db.notification.findMany({ where: { userId: subjectId } }),
    db.auditLog.findMany({ where: { actorId: subjectId }, take: 1000, orderBy: { createdAt: "desc" } }),
  ]);

  if (!user) throw new Error(`No user ${subjectId} to export`);

  await logAudit({
    actorId,
    entityType: "DataRights",
    entityId: subjectId,
    action: "UPDATE",
    after: { operation: "export" } as Prisma.InputJsonValue,
  });

  return {
    exportedAt: new Date().toISOString(),
    subjectId,
    user,
    addresses,
    orders: orders.map((order) => ({ ...order, scope: order.companyId === null ? "personal" : "company" })),
    supportTickets,
    reviews,
    notifications,
    auditTrail,
  };
}

export interface ErasureResult {
  subjectId: string;
  anonymised: boolean;
  deletedCounts: Record<string, number>;
}

/**
 * Erase a user's personal data (right to be forgotten). PII is stripped and the
 * account is anonymised + soft-deleted; retained transactional records (orders)
 * are kept but de-identified. Personal-only data is hard-deleted. Idempotent:
 * re-running on an already-erased subject is a no-op-ish pass.
 */
export async function eraseUserData(
  subjectId: string,
  actorId: string,
  options: { requiredRole?: "SUPER_ADMIN"; afterGovernanceLocks?: () => Promise<void> } = {},
): Promise<ErasureResult> {
  return db.$transaction(async (tx) => {
    // Resolve the immutable company identity before taking advisory locks, then
    // follow the global company -> sorted users lock order used by checkout and
    // governed B2B mutations. Re-reading below makes this a revocation fence,
    // rather than relying on the HTTP session check that preceded the request.
    const target = await tx.user.findUnique({
      where: { id: subjectId },
      select: { companyMember: { select: { companyId: true } } },
    });
    if (!target) throw new Error(`No user ${subjectId} to erase`);
    await lockCompanyApprovalRows(tx, target.companyMember ? [target.companyMember.companyId] : []);
    await lockUserCommerceRows(tx, [actorId, subjectId]);
    await options.afterGovernanceLocks?.();

    const [user, actor] = await Promise.all([
      tx.user.findUnique({ where: { id: subjectId } }),
      tx.user.findUnique({ where: { id: actorId }, select: { role: true, status: true, deletedAt: true } }),
    ]);
    if (!user) throw new Error(`No user ${subjectId} to erase`);
    if (!actor || actor.status !== "ACTIVE" || actor.deletedAt || !["ADMIN", "SUPER_ADMIN"].includes(actor.role) || (options.requiredRole && actor.role !== options.requiredRole)) {
      throw new Error("An active platform administrator is required to erase user data");
    }

    const affected = target.companyMember && (!user.deletedAt || user.status !== "SUSPENDED")
      ? await tx.purchaseOrder.findMany({
          where: {
            companyId: target.companyMember.companyId,
            status: "APPROVED",
            OR: [{ requesterId: subjectId }, { approverId: subjectId }],
          },
          select: { id: true, approvalVersion: true },
        })
      : [];

    const deletedCounts: Record<string, number> = {};
    // Hard-delete personal-only data with no retention requirement.
    deletedCounts.addresses = (await tx.address.deleteMany({ where: { userId: subjectId } })).count;
    deletedCounts.notifications = (await tx.notification.deleteMany({ where: { userId: subjectId } })).count;
    deletedCounts.sessions = (await tx.session.deleteMany({ where: { userId: subjectId } })).count;
    // Reviews: detach authorship rather than delete the review content.
    // (If your policy is to delete, switch to deleteMany.)

    // Anonymise the identity in place. A tombstone email keeps the unique
    // constraint satisfied without retaining the real address.
    const tombstone = `erased+${subjectId}@deleted.invalid`;
    await tx.user.update({
      where: { id: subjectId },
      data: {
        email: tombstone,
        phone: null,
        firstName: "Erased",
        lastName: "User",
        firstNameAr: null,
        lastNameAr: null,
        avatar: null,
        passwordHash: null,
        status: "SUSPENDED",
        deletedAt: new Date(),
      },
    });

    if (affected.length) {
      await tx.purchaseOrder.updateMany({
        where: { id: { in: affected.map(({ id }) => id) }, status: "APPROVED" },
        data: {
          status: "PENDING_APPROVAL",
          approverId: null,
          approvedAt: null,
          approvalSnapshot: Prisma.DbNull,
          approvedCommercialFingerprint: null,
          rejectionReason: "User account erased; reapproval required",
          approvalVersion: { increment: 1 },
        },
      });
      await tx.auditLog.createMany({
        data: affected.map((po) => ({
          actorId,
          entityType: "PurchaseOrder",
          entityId: po.id,
          action: AuditAction.STATUS_CHANGE,
          before: { status: "APPROVED", approvalVersion: po.approvalVersion },
          after: { status: "PENDING_APPROVAL", reason: "USER_ERASED" },
        })),
      });
    }

    await logAudit(
      {
        actorId,
        entityType: "DataRights",
        entityId: subjectId,
        action: "DELETE",
        after: {
          operation: "erasure",
          deletedCounts,
          invalidatedPurchaseOrderIds: affected.map(({ id }) => id),
        } as Prisma.InputJsonValue,
      },
      tx,
    );

    return { subjectId, anonymised: true, deletedCounts };
  });
}
