/**
 * A seller organisation's staff: who holds a seat, with which capabilities.
 *
 * Only the organisation's owner or a platform admin may read or change it.
 * Staff never can, whatever their own permissions say, so nobody can widen
 * their own access or anyone else's.
 */
import { AuditAction, UserRole, UserStatus, type Prisma } from "@prisma/client";
import { db } from "../client";
import { lockSellerCommercialRows, lockUserCommerceRows } from "./checkout-invariants";

/** Every capability the seller portal checks. The owner's "*" is never granted. */
export const SELLER_STAFF_PERMISSIONS = [
  "dashboard.view",
  "analytics.view",
  "catalog.view",
  "catalog.manage",
  "pricing.manage",
  "inventory.view",
  "inventory.manage",
  "orders.view",
  "orders.fulfill",
  "shipments.view",
  "shipments.manage",
  "returns.view",
  "returns.manage",
  "rfqs.view",
  "quotes.submit",
  "finance.view",
  "documents.view",
  "documents.manage",
  "settings.manage",
  "support.view",
  "support.manage",
] as const;

export type SellerStaffRefusal = "NOT_AUTHORIZED" | "INVALID_INPUT" | "EMAIL_TAKEN" | "ALREADY_MEMBER" | "NOT_FOUND";

export class SellerStaffError extends Error {
  constructor(readonly code: SellerStaffRefusal, message: string) {
    super(message);
    this.name = "SellerStaffError";
  }
}

const notAuthorized = () => new SellerStaffError("NOT_AUTHORIZED", "Only the seller owner or a platform admin manages staff");
const emailTaken = () => new SellerStaffError("EMAIL_TAKEN", "This email already belongs to another account");

/** Lock order (users, then seller) matches requireCurrentSellerActor. */
async function requireStaffManager(tx: Prisma.TransactionClient, actorId: string, sellerId: string, targetUserIds: string[] = []) {
  await lockUserCommerceRows(tx, [actorId, ...targetUserIds]);
  await lockSellerCommercialRows(tx, [sellerId]);
  const actor = await tx.user.findUnique({ where: { id: actorId }, select: { role: true, status: true, deletedAt: true } });
  const seller = await tx.sellerProfile.findUnique({
    where: { id: sellerId },
    select: { userId: true, status: true, deletedAt: true, businessNameEn: true, businessNameAr: true },
  });
  if (!actor || actor.status !== "ACTIVE" || actor.deletedAt || !seller || seller.deletedAt) throw notAuthorized();
  const platformAdmin = actor.role === UserRole.ADMIN || actor.role === UserRole.SUPER_ADMIN;
  const owner = actor.role === UserRole.SELLER_OWNER && seller.userId === actorId && seller.status === "ACTIVE";
  if (!platformAdmin && !owner) throw notAuthorized();
  return seller;
}

export interface InviteSellerStaffInput {
  sellerId: string;
  actorId: string;
  email: string;
  firstName: string;
  lastName: string;
  title?: string | null;
  permissions: readonly string[];
}

export interface SellerStaffInvitation {
  membershipId: string;
  userId: string;
  email: string;
  /** True while the person has never set a password, so a link must be mailed. */
  needsInvitation: boolean;
  firstName: string;
  sellerNameEn: string;
  sellerNameAr: string | null;
}

function parseInvitation(input: InviteSellerStaffInput) {
  const email = input.email.trim().toLowerCase();
  const firstName = input.firstName.trim();
  const lastName = input.lastName.trim();
  const title = input.title?.trim() || null;
  const permissions = [...new Set(input.permissions)];
  const invalid = (message: string) => new SellerStaffError("INVALID_INPUT", message);
  if (email.length > 254 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw invalid("Enter a valid email address");
  if (!firstName || !lastName || firstName.length > 100 || lastName.length > 100) throw invalid("Enter the person's name");
  if (title && title.length > 100) throw invalid("The job title is too long");
  const allowed: ReadonlySet<string> = new Set(SELLER_STAFF_PERMISSIONS);
  if (permissions.length === 0 || permissions.some((permission) => !allowed.has(permission))) {
    throw invalid("Choose at least one permission");
  }
  return { email, firstName, lastName, title, permissions };
}

/**
 * Invite a person by email, or update and re-invite a seat this seller already
 * holds for them. An account that exists for any other reason is refused, never
 * converted into a staff account.
 */
export async function inviteSellerStaff(input: InviteSellerStaffInput): Promise<SellerStaffInvitation> {
  const { sellerId, actorId } = input;
  const { email, firstName, lastName, title, permissions } = parseInvitation(input);
  const known = await db.user.findUnique({ where: { email }, select: { id: true } });
  try {
    return await db.$transaction(async (tx) => {
      const seller = await requireStaffManager(tx, actorId, sellerId, known ? [known.id] : []);
      const existing = await tx.user.findUnique({
        where: { email },
        select: {
          id: true, role: true, status: true, deletedAt: true, passwordHash: true, firstName: true,
          sellerMemberships: { select: { id: true, sellerId: true, isActive: true, permissions: true } },
        },
      });
      const result = { email, sellerNameEn: seller.businessNameEn, sellerNameAr: seller.businessNameAr };
      const audit = (entityId: string, action: AuditAction, after: Prisma.InputJsonObject, before?: Prisma.InputJsonObject) =>
        tx.auditLog.create({ data: { actorId, entityType: "SellerMembership", entityId, action, before, after } });

      if (!existing) {
        const user = await tx.user.create({
          data: { email, firstName, lastName, role: UserRole.SELLER_STAFF, status: UserStatus.PENDING },
        });
        const membership = await tx.sellerMembership.create({ data: { sellerId, userId: user.id, title, permissions } });
        await audit(membership.id, AuditAction.CREATE, { sellerId, userId: user.id, permissions });
        return { ...result, membershipId: membership.id, userId: user.id, firstName, needsInvitation: true };
      }

      const seat = existing.sellerMemberships.find((row) => row.sellerId === sellerId);
      if (!seat || existing.role !== UserRole.SELLER_STAFF || existing.deletedAt) throw emailTaken();
      const needsInvitation = existing.status === UserStatus.PENDING && existing.passwordHash === null;
      if (!needsInvitation) {
        if (existing.status !== UserStatus.ACTIVE) throw emailTaken();
        if (seat.isActive) throw new SellerStaffError("ALREADY_MEMBER", "This person is already on your team");
      }
      await tx.sellerMembership.update({ where: { id: seat.id }, data: { isActive: true, title, permissions } });
      await audit(seat.id, AuditAction.UPDATE, { isActive: true, permissions }, { isActive: seat.isActive, permissions: seat.permissions });
      return { ...result, membershipId: seat.id, userId: existing.id, firstName: existing.firstName, needsInvitation };
    });
  } catch (error) {
    // The address was registered between the read and the write.
    if (error && typeof error === "object" && "code" in error && error.code === "P2002") throw emailTaken();
    throw error;
  }
}

/**
 * End a seat. Takes effect on the person's next request. An account that never
 * accepted its invitation exists only for this seat, so it goes with it: the
 * address is free to register or be invited again, and the mailed link, which
 * is bound to the user id, stays dead.
 */
export async function removeSellerStaff(input: { sellerId: string; actorId: string; membershipId: string }) {
  const { sellerId, actorId, membershipId } = input;
  const target = await db.sellerMembership.findFirst({ where: { id: membershipId, sellerId }, select: { userId: true } });
  return db.$transaction(async (tx) => {
    await requireStaffManager(tx, actorId, sellerId, target ? [target.userId] : []);
    const membership = await tx.sellerMembership.findFirst({
      where: { id: membershipId, sellerId, user: { role: UserRole.SELLER_STAFF } },
      select: { id: true, userId: true, isActive: true },
    });
    if (!membership) throw new SellerStaffError("NOT_FOUND", "That person is not on this team");
    const audit = (action: AuditAction, after: Prisma.InputJsonObject) =>
      tx.auditLog.create({
        data: {
          actorId, entityType: "SellerMembership", entityId: membership.id, action,
          before: { isActive: membership.isActive }, after,
        },
      });
    // Every condition is re-checked by the delete itself, so an acceptance that
    // commits first keeps its account. The membership goes by cascade.
    const { count: neverAccepted } = await tx.user.deleteMany({
      where: {
        id: membership.userId, role: UserRole.SELLER_STAFF, status: UserStatus.PENDING, passwordHash: null,
        companyMember: { is: null }, companyJoinRequest: { is: null }, sellerProfile: { is: null }, adminProfile: { is: null },
      },
    });
    if (neverAccepted) {
      await audit(AuditAction.DELETE, { userId: membership.userId, accountDeleted: true });
      return { userId: membership.userId };
    }
    await tx.sellerMembership.update({ where: { id: membership.id }, data: { isActive: false } });
    // Ends every session already issued, so nothing waits for a token to expire.
    await tx.user.update({ where: { id: membership.userId }, data: { sessionsValidAfter: new Date() } });
    await audit(AuditAction.UPDATE, { isActive: false });
    return { userId: membership.userId };
  });
}

export type SellerStaffState = "INVITED" | "ACTIVE" | "REMOVED";

export async function listSellerStaff(input: { sellerId: string; actorId: string }) {
  const { sellerId, actorId } = input;
  return db.$transaction(async (tx) => {
    await requireStaffManager(tx, actorId, sellerId);
    const rows = await tx.sellerMembership.findMany({
      where: { sellerId, user: { role: UserRole.SELLER_STAFF } },
      orderBy: { createdAt: "asc" },
      select: {
        id: true, title: true, permissions: true, isActive: true,
        user: { select: { email: true, firstName: true, lastName: true, status: true } },
      },
    });
    return rows.map((row) => ({
      membershipId: row.id,
      email: row.user.email,
      name: `${row.user.firstName} ${row.user.lastName}`.trim(),
      title: row.title,
      permissions: row.permissions,
      state: (!row.isActive ? "REMOVED" : row.user.status === UserStatus.PENDING ? "INVITED" : "ACTIVE") as SellerStaffState,
    }));
  });
}
