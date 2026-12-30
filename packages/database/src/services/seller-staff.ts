import { Prisma } from "@prisma/client";
import { db, AuditAction, type Language } from "../index";
import { lockSellerCommercialRows, lockUserCommerceRows } from "./checkout-invariants";
import { hashSellerPassword } from "./seller-registration";

/**
 * Seller staff: invitations, permissions and removal.
 *
 * Team management belongs to the seller's owner alone, and every write here
 * re-checks that inside its own transaction. Audit rows carry ids and
 * permissions, never an email address, because they outlive an erasure.
 *
 * No node:crypto: this module is re-exported from the barrel that edge
 * middleware imports, so the token uses Web Crypto.
 */

/**
 * Every capability a staff member may be given: the permission strings the
 * seller portal and its services actually check. "*" is the owner's and is not
 * in this list, so it cannot be granted; neither can team management or payout
 * bank details, which check for the owner account itself.
 */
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

export type SellerStaffPermission = (typeof SELLER_STAFF_PERMISSIONS)[number];

/**
 * These only unlock buttons on a page another permission opens. Granted alone
 * they would give a login with nowhere to go.
 */
export const SELLER_STAFF_PERMISSION_REQUIRES: Partial<Record<SellerStaffPermission, SellerStaffPermission>> = {
  "pricing.manage": "catalog.manage",
  "support.manage": "support.view",
};

export const SELLER_STAFF_INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export class SellerStaffError extends Error {
  constructor(
    public readonly code:
      | "NOT_OWNER"
      | "INVALID_INPUT"
      | "ALREADY_MEMBER"
      | "REMOVED_MEMBER"
      | "NOT_FOUND"
      | "INVITE_UNUSABLE",
    message: string,
  ) {
    super(message);
    this.name = "SellerStaffError";
  }
}

/** One answer for every dead link, so the page says nothing about any account. */
const unusable = () => new SellerStaffError("INVITE_UNUSABLE", "This invitation cannot be used");

function grantablePermissions(requested: readonly string[]): string[] {
  const unique = [...new Set(requested)];
  if (!unique.length || unique.some((p) => !(SELLER_STAFF_PERMISSIONS as readonly string[]).includes(p))) {
    throw new SellerStaffError("INVALID_INPUT", "Choose at least one permission from the list");
  }
  for (const [permission, needed] of Object.entries(SELLER_STAFF_PERMISSION_REQUIRES)) {
    if (unique.includes(permission) && !unique.includes(needed)) {
      throw new SellerStaffError("INVALID_INPUT", `${permission} also needs ${needed}`);
    }
  }
  return unique;
}

const toHex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

async function hashToken(token: string): Promise<string> {
  return toHex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token))));
}

async function requireTeamOwner(
  tx: Prisma.TransactionClient,
  actorId: string,
  sellerId: string,
  otherUserIds: string[] = [],
) {
  await lockUserCommerceRows(tx, [actorId, ...otherUserIds]);
  await lockSellerCommercialRows(tx, [sellerId]);
  const actor = await tx.user.findUnique({
    where: { id: actorId },
    select: {
      role: true,
      status: true,
      deletedAt: true,
      sellerProfile: { select: { id: true, status: true, deletedAt: true, businessNameEn: true, businessNameAr: true } },
    },
  });
  const seller = actor?.sellerProfile;
  if (
    !actor ||
    actor.status !== "ACTIVE" ||
    actor.deletedAt ||
    actor.role !== "SELLER_OWNER" ||
    !seller ||
    seller.id !== sellerId ||
    seller.status !== "ACTIVE" ||
    seller.deletedAt
  ) {
    throw new SellerStaffError("NOT_OWNER", "Only the store owner can manage the team");
  }
  return seller;
}

export async function inviteSellerStaff(input: {
  sellerId: string;
  actorId: string;
  email: string;
  title?: string | null;
  permissions: readonly string[];
}) {
  const email = input.email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    throw new SellerStaffError("INVALID_INPUT", "Enter a valid email address");
  }
  const permissions = grantablePermissions(input.permissions);
  const token = toHex(crypto.getRandomValues(new Uint8Array(32)));
  const tokenHash = await hashToken(token);

  return db.$transaction(async (tx) => {
    const seller = await requireTeamOwner(tx, input.actorId, input.sellerId);
    // Only this store's own team is consulted. Whether an account exists
    // elsewhere is deliberately not looked at until the link is used.
    const team = await tx.sellerMembership.findMany({
      where: { sellerId: input.sellerId },
      select: { isActive: true, user: { select: { email: true } } },
    });
    const member = team.find((row) => row.user.email.toLowerCase() === email);
    if (member?.isActive) throw new SellerStaffError("ALREADY_MEMBER", "This person is already on your team");
    if (member) throw new SellerStaffError("REMOVED_MEMBER", "This person was removed; restore them instead");

    // A new link replaces any earlier one for the same address.
    await tx.sellerInvitation.updateMany({
      where: { sellerId: input.sellerId, email, acceptedAt: null, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    const invitation = await tx.sellerInvitation.create({
      data: {
        sellerId: input.sellerId,
        email,
        title: input.title?.trim() || null,
        permissions,
        tokenHash,
        expiresAt: new Date(Date.now() + SELLER_STAFF_INVITE_TTL_MS),
        invitedById: input.actorId,
      },
    });
    await tx.auditLog.create({
      data: {
        actorId: input.actorId,
        sellerId: input.sellerId,
        entityType: "SellerStaffInvitation",
        entityId: invitation.id,
        action: AuditAction.CREATE,
        after: { permissions, expiresAt: invitation.expiresAt.toISOString() },
      },
    });
    return {
      invitationId: invitation.id,
      token,
      expiresAt: invitation.expiresAt,
      email,
      sellerNameEn: seller.businessNameEn,
      sellerNameAr: seller.businessNameAr,
    };
  });
}

export async function revokeSellerStaffInvitation(input: {
  sellerId: string;
  actorId: string;
  invitationId: string;
}) {
  await db.$transaction(async (tx) => {
    await requireTeamOwner(tx, input.actorId, input.sellerId);
    const revoked = await tx.sellerInvitation.updateMany({
      where: { id: input.invitationId, sellerId: input.sellerId, acceptedAt: null, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (revoked.count !== 1) throw new SellerStaffError("NOT_FOUND", "That invitation is no longer pending");
    await tx.auditLog.create({
      data: {
        actorId: input.actorId,
        sellerId: input.sellerId,
        entityType: "SellerStaffInvitation",
        entityId: input.invitationId,
        action: AuditAction.STATUS_CHANGE,
        after: { revoked: true },
      },
    });
  });
}

async function findUsableInvitation(client: Prisma.TransactionClient, tokenHash: string) {
  const invitation = await client.sellerInvitation.findUnique({
    where: { tokenHash },
    include: { seller: { select: { status: true, deletedAt: true, businessNameEn: true, businessNameAr: true } } },
  });
  if (
    !invitation ||
    invitation.acceptedAt ||
    invitation.revokedAt ||
    invitation.expiresAt <= new Date() ||
    invitation.seller.status !== "ACTIVE" ||
    invitation.seller.deletedAt
  ) {
    return null;
  }
  return invitation;
}

/** What the accept page may show the holder of a live link. Null for every other link. */
export async function previewSellerStaffInvitation(token: string) {
  if (!/^[0-9a-f]{64}$/.test(token)) return null;
  const invitation = await findUsableInvitation(db, await hashToken(token));
  return invitation
    ? {
        email: invitation.email,
        sellerNameEn: invitation.seller.businessNameEn,
        sellerNameAr: invitation.seller.businessNameAr,
        expiresAt: invitation.expiresAt,
      }
    : null;
}

/**
 * Create the staff login named by an invitation. It only ever creates: an
 * address that already has an account, of any kind, is refused with the same
 * answer as a dead link, and that account is left exactly as it was.
 */
export async function acceptSellerStaffInvitation(input: {
  token: string;
  firstName: string;
  lastName: string;
  password: string;
  language: Language;
  /** The terms version the invitee accepted on the form. */
  termsVersion: string;
}) {
  const firstName = input.firstName.trim();
  const lastName = input.lastName.trim();
  if (!firstName || !lastName || input.password.length < 8 || input.password.length > 128 || !input.termsVersion) {
    throw new SellerStaffError("INVALID_INPUT", "Name, password and terms acceptance are required");
  }
  if (!/^[0-9a-f]{64}$/.test(input.token)) throw unusable();
  const tokenHash = await hashToken(input.token);
  const passwordHash = await hashSellerPassword(input.password);
  const found = await findUsableInvitation(db, tokenHash);
  if (!found) throw unusable();

  try {
    return await db.$transaction(async (tx) => {
      await lockSellerCommercialRows(tx, [found.sellerId]);
      const invitation = await findUsableInvitation(tx, tokenHash);
      if (!invitation) throw unusable();
      const existing = await tx.$queryRaw<{ id: string }[]>(
        Prisma.sql`SELECT id FROM "User" WHERE lower(email) = ${invitation.email} LIMIT 1`,
      );
      if (existing.length) throw unusable();
      const claimed = await tx.sellerInvitation.updateMany({
        where: { id: invitation.id, acceptedAt: null, revokedAt: null },
        data: { acceptedAt: new Date() },
      });
      if (claimed.count !== 1) throw unusable();

      const user = await tx.user.create({
        data: {
          email: invitation.email,
          passwordHash,
          firstName,
          lastName,
          role: "SELLER_STAFF",
          status: "ACTIVE",
          language: input.language,
          termsVersion: input.termsVersion,
          termsAcceptedAt: new Date(),
        },
        select: { id: true },
      });
      const membership = await tx.sellerMembership.create({
        data: { sellerId: invitation.sellerId, userId: user.id, title: invitation.title, permissions: invitation.permissions },
      });
      await tx.auditLog.createMany({
        data: [
          {
            actorId: user.id,
            sellerId: invitation.sellerId,
            entityType: "SellerStaffInvitation",
            entityId: invitation.id,
            action: AuditAction.STATUS_CHANGE,
            after: { accepted: true },
          },
          {
            actorId: user.id,
            sellerId: invitation.sellerId,
            entityType: "SellerMembership",
            entityId: membership.id,
            action: AuditAction.CREATE,
            after: { userId: user.id, permissions: membership.permissions },
          },
        ],
      });
      return { userId: user.id, email: invitation.email };
    });
  } catch (error) {
    // A second acceptance or registration of the same address won the race.
    if (error instanceof Error && "code" in error && error.code === "P2002") throw unusable();
    throw error;
  }
}

export async function listSellerTeam(input: { sellerId: string; actorId: string }) {
  return db.$transaction(async (tx) => {
    await requireTeamOwner(tx, input.actorId, input.sellerId);
    const members = await tx.sellerMembership.findMany({
      where: { sellerId: input.sellerId, userId: { not: input.actorId } },
      orderBy: { createdAt: "asc" },
      include: { user: { select: { email: true, firstName: true, lastName: true } } },
    });
    const invitations = await tx.sellerInvitation.findMany({
      where: { sellerId: input.sellerId, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: "desc" },
      select: { id: true, email: true, title: true, permissions: true, expiresAt: true },
    });
    return {
      members: members.map((m) => ({
        id: m.id,
        email: m.user.email,
        firstName: m.user.firstName,
        lastName: m.user.lastName,
        title: m.title,
        permissions: m.permissions,
        isActive: m.isActive,
      })),
      invitations,
    };
  });
}

/** Owner-checked write to one staff membership of the owner's own store. */
async function withStaffMember<T>(
  input: { sellerId: string; actorId: string; membershipId: string },
  write: (
    tx: Prisma.TransactionClient,
    member: { id: string; userId: string; isActive: boolean; permissions: string[]; user: { email: string } },
  ) => Promise<T>,
): Promise<T> {
  const target = await db.sellerMembership.findUnique({ where: { id: input.membershipId }, select: { userId: true } });
  return db.$transaction(async (tx) => {
    await requireTeamOwner(tx, input.actorId, input.sellerId, target ? [target.userId] : []);
    const member = await tx.sellerMembership.findFirst({
      where: { id: input.membershipId, sellerId: input.sellerId, user: { role: "SELLER_STAFF", deletedAt: null } },
      select: { id: true, userId: true, isActive: true, permissions: true, user: { select: { email: true } } },
    });
    if (!member) throw new SellerStaffError("NOT_FOUND", "That team member was not found");
    return write(tx, member);
  });
}

function auditMember(
  tx: Prisma.TransactionClient,
  input: { sellerId: string; actorId: string; membershipId: string },
  action: AuditAction,
  before: Prisma.InputJsonValue,
  after: Prisma.InputJsonValue,
) {
  return tx.auditLog.create({
    data: {
      actorId: input.actorId,
      sellerId: input.sellerId,
      entityType: "SellerMembership",
      entityId: input.membershipId,
      action,
      before,
      after,
    },
  });
}

export async function updateSellerStaffPermissions(input: {
  sellerId: string;
  actorId: string;
  membershipId: string;
  permissions: readonly string[];
}) {
  const permissions = grantablePermissions(input.permissions);
  await withStaffMember(input, async (tx, member) => {
    await tx.sellerMembership.update({ where: { id: member.id }, data: { permissions } });
    await auditMember(tx, input, AuditAction.UPDATE, { permissions: member.permissions }, { permissions });
  });
}

/** Deactivate the membership and end the person's sessions. */
export async function removeSellerStaff(input: { sellerId: string; actorId: string; membershipId: string }) {
  await withStaffMember(input, async (tx, member) => {
    if (!member.isActive) throw new SellerStaffError("NOT_FOUND", "That team member was already removed");
    await tx.sellerMembership.update({ where: { id: member.id }, data: { isActive: false } });
    await tx.user.update({ where: { id: member.userId }, data: { sessionsValidAfter: new Date() } });
    await tx.sellerInvitation.updateMany({
      where: { sellerId: input.sellerId, email: member.user.email.toLowerCase(), acceptedAt: null, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await auditMember(tx, input, AuditAction.STATUS_CHANGE, { isActive: true }, { isActive: false });
  });
}

/** Give a removed member their access back. Their old sessions stay ended. */
export async function restoreSellerStaff(input: { sellerId: string; actorId: string; membershipId: string }) {
  await withStaffMember(input, async (tx, member) => {
    if (member.isActive) throw new SellerStaffError("NOT_FOUND", "That team member is already active");
    await tx.sellerMembership.update({ where: { id: member.id }, data: { isActive: true } });
    await auditMember(tx, input, AuditAction.STATUS_CHANGE, { isActive: false }, { isActive: true });
  });
}
