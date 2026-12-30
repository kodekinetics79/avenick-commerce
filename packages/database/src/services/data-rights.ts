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
 *     (own addresses, cart, notifications, sessions, tokens, memberships) is
 *     deleted outright. USER_RELATION_POLICY records the decision for every
 *     relation on User.
 *   - Both operations are logged to the audit trail (who, when, which subject),
 *     because "we handled the request" must itself be provable.
 *   - Erasure runs in a single transaction so a partial erasure can't leave the
 *     subject half-forgotten.
 */
import { AuditAction, db, Prisma } from "../index";
import { logAudit } from "./audit";
import { lockCompanyApprovalRows, lockSellerCommercialRows, lockUserCommerceRows } from "./checkout-invariants";
import { DEMO_REVIEW_MARKER, NON_DEMO_REVIEW_WHERE } from "./products";

type RelationPolicy = {
  /** Prisma delegate that holds the related rows. */
  model: keyof Prisma.TransactionClient;
  exported: boolean;
  erasure: "delete" | "anonymise" | "retain";
  reason: string;
};

/**
 * The export and erasure decision for EVERY relation on User. A test compares
 * these keys with the Prisma DMMF, so a new relation fails the build until
 * somebody decides what a data-subject request does with it.
 */
export const USER_RELATION_POLICY: Record<string, RelationPolicy> = {
  sellerProfile: { model: "sellerProfile", exported: true, erasure: "retain", reason: "The store's record is kept; an active store is suspended when its owner is erased" },
  adminProfile: { model: "adminProfile", exported: true, erasure: "retain", reason: "Holds ids and a date only" },
  companyMember: { model: "companyMember", exported: true, erasure: "delete", reason: "The person's own seat; company records are untouched" },
  companyJoinRequest: { model: "companyJoinRequest", exported: true, erasure: "delete", reason: "The person's own application" },
  addresses: { model: "address", exported: true, erasure: "delete", reason: "Own addresses are deleted; company addresses are only detached" },
  cart: { model: "cart", exported: true, erasure: "delete", reason: "Personal only" },
  orders: { model: "order", exported: true, erasure: "retain", reason: "Accounting and tax records" },
  sessions: { model: "session", exported: false, erasure: "delete", reason: "Holds only a session secret and its dates" },
  notifications: { model: "notification", exported: true, erasure: "delete", reason: "Personal only" },
  auditLogs: { model: "auditLog", exported: true, erasure: "retain", reason: "Accountability trail" },
  companiesVerified: { model: "company", exported: false, erasure: "retain", reason: "Another organisation's record; the action is in the audit trail" },
  documentsReviewed: { model: "companyDocument", exported: false, erasure: "retain", reason: "Another organisation's record" },
  sentMessages: { model: "message", exported: true, erasure: "retain", reason: "Commercial correspondence between a buyer and a supplier" },
  customerActivities: { model: "customerActivity", exported: true, erasure: "delete", reason: "Behavioural data about the person" },
  reviews: { model: "productReview", exported: true, erasure: "anonymise", reason: "The rating stays in the product aggregate; the text is removed" },
  supportTickets: { model: "supportTicket", exported: true, erasure: "anonymise", reason: "Text of the person's own tickets is removed; seller organisation tickets stay" },
  supportMessages: { model: "supportMessage", exported: true, erasure: "anonymise", reason: "The person's own replies are removed; seller and platform staff answers stay" },
  sellerMemberships: { model: "sellerMembership", exported: true, erasure: "delete", reason: "The person's own seat in a seller organisation" },
  rfqInvitationsSent: { model: "rFQSupplierInvitation", exported: false, erasure: "retain", reason: "Sourcing record of the RFQ" },
  rfqQuotesSubmitted: { model: "rFQQuote", exported: false, erasure: "retain", reason: "Immutable commercial record of the seller" },
  rfqQuotesAccepted: { model: "rFQQuote", exported: false, erasure: "retain", reason: "Immutable record of a commercial award" },
  rfqRequests: { model: "rFQRequest", exported: true, erasure: "retain", reason: "Commercial record that quotes and purchase orders depend on" },
  purchaseOrdersRequested: { model: "purchaseOrder", exported: true, erasure: "retain", reason: "Company accounting record" },
  purchaseOrdersApproved: { model: "purchaseOrder", exported: true, erasure: "retain", reason: "Company accounting record" },
  refreshTokens: { model: "refreshToken", exported: true, erasure: "delete", reason: "Credential with device and IP details" },
  deviceTokens: { model: "deviceToken", exported: true, erasure: "delete", reason: "Push registration of the person's device" },
};

const ERASED = "[erased]";

/** Everything we hold about a user, assembled for a data-access request. */
export interface UserDataExport {
  exportedAt: string;
  subjectId: string;
  user: unknown;
  companyMembership: unknown;
  companyJoinRequest: unknown;
  sellerProfile: unknown;
  sellerMemberships: unknown[];
  sellerInvitations: unknown[];
  adminProfile: unknown;
  addresses: unknown[];
  cart: unknown;
  orders: Array<Prisma.OrderGetPayload<{ include: { items: true } }> & { scope: "personal" | "company" }>;
  returns: unknown[];
  rfqs: unknown[];
  purchaseOrders: unknown[];
  messages: unknown[];
  supportTickets: unknown[];
  supportReplies: unknown[];
  reviews: unknown[];
  notifications: unknown[];
  customerActivity: unknown[];
  signInDevices: unknown[];
  pushDevices: unknown[];
  auditTrail: unknown[];
}

/**
 * Assemble a full export of a user's personal data (right to access /
 * portability). Returns a JSON-serialisable object the caller delivers to the
 * subject. Records the access in the audit log.
 */
export async function exportUserData(subjectId: string, actorId: string): Promise<UserDataExport> {
  // A placing or requesting user id does not grant enduring access to company
  // records. Each query carries the membership predicate itself, so the export
  // uses current authority.
  const currentCompany = {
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
  } satisfies Prisma.CompanyWhereInput;
  // Same rule for seller organisation records.
  const currentSeller = (permissions?: string[]): Prisma.SellerProfileWhereInput => ({
    status: "ACTIVE",
    deletedAt: null,
    OR: [
      { userId: subjectId, user: { role: "SELLER_OWNER", status: "ACTIVE", deletedAt: null } },
      { sellerMemberships: { some: {
        userId: subjectId,
        isActive: true,
        ...(permissions ? { permissions: { hasSome: permissions } } : {}),
        user: { role: "SELLER_STAFF", status: "ACTIVE", deletedAt: null },
      } } },
    ],
  });
  const supportSeller = currentSeller(["support.view", "*"]);

  const user = await db.user.findUnique({
    where: { id: subjectId },
    select: {
      id: true, email: true, phone: true, firstName: true, lastName: true,
      firstNameAr: true, lastNameAr: true, avatar: true, role: true, status: true,
      language: true, createdAt: true, emailVerified: true, phoneVerified: true,
      termsVersion: true, termsAcceptedAt: true,
    },
  });
  if (!user) throw new Error(`No user ${subjectId} to export`);

  // Explicit selects below keep secrets and other people's ids out of the file.
  const [
    companyMembership, companyJoinRequest, sellerProfile, sellerMemberships, adminProfile,
    addresses, cart, orders, rfqs, purchaseOrders, supportTickets, supportReplies, reviews,
    notifications, customerActivity, signInDevices, pushDevices, auditTrail,
  ] = await Promise.all([
    db.companyMember.findUnique({
      where: { userId: subjectId },
      select: { companyId: true, role: true, department: true, spendLimit: true, isActive: true, joinedAt: true },
    }),
    db.companyJoinRequest.findUnique({
      where: { userId: subjectId },
      select: {
        companyId: true, status: true, requestedRole: true, department: true, emailDomain: true,
        emailVerifiedAt: true, decidedAt: true, rejectionReason: true, createdAt: true,
      },
    }),
    db.sellerProfile.findUnique({
      where: { userId: subjectId },
      select: {
        id: true, businessNameEn: true, businessNameAr: true, crNumber: true, vatNumber: true,
        type: true, country: true, city: true, description: true, descriptionAr: true,
        logo: true, banner: true, status: true, createdAt: true,
      },
    }),
    db.sellerMembership.findMany({
      where: { userId: subjectId },
      select: { sellerId: true, title: true, permissions: true, isActive: true, createdAt: true },
    }),
    db.adminProfile.findUnique({ where: { userId: subjectId }, select: { id: true, createdAt: true } }),
    db.address.findMany({ where: { userId: subjectId } }),
    db.cart.findUnique({
      where: { userId: subjectId },
      select: {
        currency: true, updatedAt: true,
        items: { select: { productId: true, variantId: true, qty: true, priceAED: true, addedAt: true } },
      },
    }),
    // Limit this personal export to the subject's own orders; a company ledger
    // export must not pull colleagues' PII into this file.
    db.order.findMany({
      where: {
        userId: subjectId,
        OR: [
          { type: "B2C", companyId: null },
          { type: "B2B", company: currentCompany },
        ],
      },
      include: { items: true },
    }),
    db.rFQRequest.findMany({
      where: { buyerId: subjectId, OR: [{ companyId: null }, { company: currentCompany }] },
      select: {
        id: true, rfqNumber: true, companyId: true, status: true, currency: true, notes: true,
        totalQuoted: true, requiredBy: true, createdAt: true,
        items: { select: { productId: true, nameEn: true, quantity: true, notes: true } },
      },
    }),
    db.purchaseOrder.findMany({
      where: { company: currentCompany, OR: [{ requesterId: subjectId }, { approverId: subjectId }] },
      select: {
        id: true, poNumber: true, companyId: true, status: true, currency: true, total: true,
        createdAt: true, approvedAt: true, requesterId: true, approverId: true,
      },
    }),
    // A seller organisation ticket opens with the requester's SELLER reply and
    // is visible only while that person still has support access.
    db.supportTicket.findMany({
      where: {
        userId: subjectId,
        OR: [
          { replies: { none: { authorId: subjectId, authorRole: "SELLER" } } },
          { seller: supportSeller },
        ],
      },
      include: { replies: { select: { authorRole: true, body: true, createdAt: true } } },
    }),
    db.supportMessage.findMany({
      where: { authorId: subjectId, authorRole: "SELLER", ticket: { userId: { not: subjectId }, seller: supportSeller } },
      select: { ticketId: true, body: true, createdAt: true },
    }),
    db.productReview.findMany({ where: { userId: subjectId } }),
    db.notification.findMany({ where: { userId: subjectId } }),
    db.customerActivity.findMany({
      where: { buyerId: subjectId },
      select: { type: true, productId: true, orderId: true, metadata: true, createdAt: true },
    }),
    db.refreshToken.findMany({
      where: { userId: subjectId },
      select: { deviceId: true, userAgent: true, ipAddress: true, createdAt: true, expiresAt: true, revokedAt: true },
    }),
    db.deviceToken.findMany({
      where: { userId: subjectId },
      select: { platform: true, locale: true, appVersion: true, createdAt: true, revokedAt: true },
    }),
    // No before/after: those payloads describe the records acted on, which can
    // belong to other people.
    db.auditLog.findMany({
      where: { actorId: subjectId },
      take: 1000,
      orderBy: { createdAt: "desc" },
      select: { entityType: true, entityId: true, action: true, ipAddress: true, userAgent: true, createdAt: true },
    }),
  ]);

  // A team invitation is keyed by the address it was sent to, not by a user id.
  // Never the token hash, and not the id of the owner who sent it.
  const sellerInvitations = await db.sellerInvitation.findMany({
    where: { email: user.email.toLowerCase() },
    select: {
      sellerId: true, seller: { select: { businessNameEn: true } }, email: true, title: true, permissions: true,
      createdAt: true, expiresAt: true, acceptedAt: true, revokedAt: true,
    },
  });

  const orderIds = orders.map((order) => order.id);
  // A buyer can message a seller about an order a colleague placed. Their own
  // words belong in the export while they can still see that company's records.
  const companyOrders = await db.order.findMany({ where: { type: "B2B", company: currentCompany }, select: { id: true } });
  const threadOrderIds = [...orderIds, ...companyOrders.map((order) => order.id)];
  const [returns, messages] = await Promise.all([
    db.returnRequest.findMany({
      where: { orderId: { in: orderIds } },
      select: {
        returnNumber: true, orderId: true, reason: true, status: true, refundAmount: true,
        resolution: true, createdAt: true,
        items: { select: { orderItemId: true, quantity: true, grossAmount: true } },
      },
    }),
    // Only what the person wrote, and only where they may still see the conversation.
    db.message.findMany({
      where: {
        senderId: subjectId,
        OR: [
          { senderType: { not: "SELLER" }, rfq: { OR: [{ companyId: null }, { company: currentCompany }] } },
          {
            senderType: { not: "SELLER" },
            rfqId: null,
            OR: [
              { threadId: null },
              { thread: { rfqId: null, orderId: null } },
              { thread: { rfqId: null, orderId: { in: threadOrderIds } } },
            ],
          },
          {
            senderType: "SELLER",
            OR: [
              { thread: { seller: currentSeller() } },
              { threadId: null, rfq: { OR: [{ seller: currentSeller() }, { invitations: { some: { seller: currentSeller() } } }] } },
            ],
          },
        ],
      },
      select: { threadId: true, rfqId: true, senderType: true, body: true, attachments: true, createdAt: true },
    }),
  ]);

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
    companyMembership,
    companyJoinRequest,
    sellerProfile,
    sellerMemberships,
    sellerInvitations,
    adminProfile,
    addresses,
    cart,
    orders: orders.map((order) => ({ ...order, scope: order.companyId === null ? "personal" : "company" })),
    returns,
    rfqs,
    purchaseOrders: purchaseOrders.map(({ requesterId, approverId, ...po }) => ({
      ...po, requestedByYou: requesterId === subjectId, approvedByYou: approverId === subjectId,
    })),
    messages,
    supportTickets,
    supportReplies,
    reviews,
    notifications,
    customerActivity,
    signInDevices,
    pushDevices,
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
    // Hard-delete personal-only data with no retention requirement. A company's
    // address outlives the person who entered it.
    deletedCounts.addresses = (await tx.address.deleteMany({ where: { userId: subjectId, companyId: null } })).count;
    await tx.address.updateMany({ where: { userId: subjectId, companyId: { not: null } }, data: { userId: null } });
    deletedCounts.cart = (await tx.cart.deleteMany({ where: { userId: subjectId } })).count;
    deletedCounts.refreshTokens = (await tx.refreshToken.deleteMany({ where: { userId: subjectId } })).count;
    deletedCounts.deviceTokens = (await tx.deviceToken.deleteMany({ where: { userId: subjectId } })).count;
    deletedCounts.companyMembership = (await tx.companyMember.deleteMany({ where: { userId: subjectId } })).count;
    // Join notifications sit in the company admins' inboxes but name the
    // applicant, so they go too — found while the request that links them exists.
    const joinRequest = await tx.companyJoinRequest.findUnique({ where: { userId: subjectId }, select: { id: true } });
    if (joinRequest) {
      deletedCounts.joinNotifications = (await tx.notification.deleteMany({
        where: { data: { path: ["joinRequestId"], equals: joinRequest.id } },
      })).count;
    }
    deletedCounts.joinRequests = (await tx.companyJoinRequest.deleteMany({ where: { userId: subjectId } })).count;
    deletedCounts.sellerMemberships = (await tx.sellerMembership.deleteMany({ where: { userId: subjectId } })).count;
    // Keyed by address, so it must run before the email is replaced.
    deletedCounts.sellerInvitations = (await tx.sellerInvitation.deleteMany({ where: { email: user.email.toLowerCase() } })).count;
    deletedCounts.customerActivities = (await tx.customerActivity.deleteMany({ where: { buyerId: subjectId } })).count;
    // Keyed by number, not user, so it must run before the phone is cleared.
    if (user.phone) deletedCounts.otpChallenges = (await tx.otpChallenge.deleteMany({ where: { phone: user.phone } })).count;
    deletedCounts.notifications = (await tx.notification.deleteMany({ where: { userId: subjectId } })).count;
    deletedCounts.sessions = (await tx.session.deleteMany({ where: { userId: subjectId } })).count;

    // A store cannot keep selling without the person who answers for it. Only an
    // ACTIVE store changes: a rejected one stays rejected, and a pending one can
    // no longer be approved because its owner is gone.
    const store = await tx.sellerProfile.findUnique({ where: { userId: subjectId }, select: { id: true } });
    if (store) {
      await lockSellerCommercialRows(tx, [store.id]);
      // Nobody is left to answer for a new team member.
      deletedCounts.storeInvitations = (await tx.sellerInvitation.deleteMany({ where: { sellerId: store.id, acceptedAt: null } })).count;
      const closed = await tx.sellerProfile.updateMany({ where: { id: store.id, status: "ACTIVE" }, data: { status: "SUSPENDED" } });
      if (closed.count) {
        await tx.auditLog.create({
          data: {
            actorId,
            sellerId: store.id,
            entityType: "SellerProfile",
            entityId: store.id,
            action: AuditAction.STATUS_CHANGE,
            before: { status: "ACTIVE" },
            after: { status: "SUSPENDED", reason: "OWNER_ERASED" },
          },
        });
      }
    }

    // Strip the person's words and notes about them; keep the rows that
    // aggregates and sellers' order totals depend on. A seller organisation
    // ticket (one the requester opened with a SELLER reply) is the store's
    // record.
    // A demo review is hidden by its text or its author's address, and both are
    // erased here, so it keeps the marker. Run both before the email changes.
    await tx.productReview.updateMany({ where: { userId: subjectId, ...NON_DEMO_REVIEW_WHERE }, data: { title: null, body: null } });
    await tx.productReview.updateMany({ where: { userId: subjectId, NOT: NON_DEMO_REVIEW_WHERE }, data: { title: DEMO_REVIEW_MARKER, body: null } });
    await tx.supportTicket.updateMany({
      where: {
        userId: subjectId,
        OR: [{ sellerId: null }, { replies: { none: { authorId: subjectId, authorRole: "SELLER" } } }],
      },
      data: { subject: ERASED, description: ERASED },
    });
    // Their own support replies can hold anything they typed; staff answers stay.
    await tx.supportMessage.updateMany({ where: { authorId: subjectId, authorRole: "CUSTOMER" }, data: { body: ERASED } });
    await tx.sellerCustomer.updateMany({ where: { buyerId: subjectId }, data: { notes: null, tags: [] } });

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
        sessionsValidAfter: new Date(),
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
