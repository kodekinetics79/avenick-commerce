/**
 * An invitation nobody accepted does not hold its email address.
 *
 * A staff invitation (seller or company) writes a PENDING, passwordless User
 * before the person has done anything, so anyone able to invite could keep a
 * stranger's address from ever registering. Registration releases such a row:
 * the account and its seat are deleted and the registrant gets a new, ordinary
 * account. Nothing from the invitation carries over, and the mailed link, which
 * is bound to the deleted user id, stops working.
 *
 * One exception: an application to join the company that sent the invitation
 * keeps it (`keepCompanyId`). Otherwise a stranger could file the application
 * under their own password, the invitee would confirm the address when mailed,
 * and the admin, expecting this person, would approve.
 */
import { AuditAction, UserRole, UserStatus, type Prisma } from "@prisma/client";
import { lockUserCommerceRows } from "./checkout-invariants";

const none = { none: {} } as const;

/**
 * An account that is nothing but an invitation. Fails closed: a password, a
 * proven mailbox or phone, any profile, or any record of the person's own
 * keeps the account out.
 */
function invitationOnly(userId: string, keepCompanyId?: string): Prisma.UserWhereInput {
  return {
    id: userId,
    ...(keepCompanyId ? { NOT: { companyMember: { is: { companyId: keepCompanyId } } } } : {}),
    status: UserStatus.PENDING,
    passwordHash: null,
    deletedAt: null,
    emailVerified: null,
    phoneVerified: null,
    termsAcceptedAt: null,
    sellerProfile: { is: null },
    adminProfile: { is: null },
    companyJoinRequest: { is: null },
    cart: { is: null },
    addresses: none, orders: none, sessions: none, refreshTokens: none, deviceTokens: none,
    notifications: none, auditLogs: none, sentMessages: none, customerActivities: none,
    reviews: none, supportTickets: none, supportMessages: none,
    companiesVerified: none, documentsReviewed: none,
    rfqRequests: none, rfqInvitationsSent: none, rfqQuotesSubmitted: none, rfqQuotesAccepted: none,
    purchaseOrdersRequested: none, purchaseOrdersApproved: none,
    OR: [
      { role: UserRole.SELLER_STAFF, sellerMemberships: { some: {} }, companyMember: { is: null } },
      {
        role: { in: [UserRole.CONSUMER, UserRole.COMPANY_ADMIN, UserRole.COMPANY_BUYER, UserRole.COMPANY_APPROVER] },
        sellerMemberships: none,
        // A colleague's invitation comes from a company that has a working
        // admin. The sole member an administrator opened a company for is that
        // company's owner record and stays.
        companyMember: {
          is: {
            company: {
              members: {
                some: {
                  userId: { not: userId },
                  role: UserRole.COMPANY_ADMIN,
                  isActive: true,
                  user: { status: UserStatus.ACTIVE, deletedAt: null },
                },
              },
            },
          },
        },
      },
    ],
  };
}

/**
 * Call inside the transaction that creates the new account, so a registration
 * that fails leaves the invitation as it was.
 *
 * Returns whether the address (already trimmed and lower-cased) is now free.
 */
export async function releaseUnacceptedInvite(
  tx: Prisma.TransactionClient,
  email: string,
  keepCompanyId?: string,
): Promise<boolean> {
  const account = await tx.user.findUnique({ where: { email }, select: { id: true } });
  if (!account) return true;
  const releasable = invitationOnly(account.id, keepCompanyId);
  // Checked before locking, so an anonymous registration never locks a real
  // account, and again under the locks.
  if (!(await tx.user.findFirst({ where: releasable, select: { id: true } }))) return false;
  // The advisory lock orders this against the invite and removal services; the
  // row lock against an acceptance of the link, which takes no other.
  await lockUserCommerceRows(tx, [account.id]);
  await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${account.id} FOR UPDATE`;
  const invitee = await tx.user.findFirst({
    where: releasable,
    select: {
      id: true,
      companyMember: { select: { id: true, companyId: true } },
      sellerMemberships: { select: { id: true, sellerId: true } },
    },
  });
  if (!invitee) return false;

  const released = (entityType: string, entityId: string, scope: { sellerId?: string; companyId?: string }) =>
    tx.auditLog.create({
      data: {
        ...scope, entityType, entityId, action: AuditAction.DELETE,
        after: { userId: invitee.id, accountDeleted: true, releasedBy: "registration" },
      },
    });
  for (const seat of invitee.sellerMemberships) await released("SellerMembership", seat.id, { sellerId: seat.sellerId });
  if (invitee.companyMember) {
    const { id, companyId } = invitee.companyMember;
    await released("CompanyMember", id, { companyId });
    await tx.companyMember.delete({ where: { id } });
  }
  // Seller seats go by cascade.
  await tx.user.delete({ where: { id: invitee.id } });
  return true;
}
