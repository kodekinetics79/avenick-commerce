import bcrypt from "bcryptjs";
import { Prisma } from "@prisma/client";
import { db, AuditAction, type Country, type Language, type SellerStatus, type SellerTier, type SellerType } from "../index";
import { lockSellerCommercialRows, lockUserCommerceRows, requireCurrentAdminActor } from "./checkout-invariants";
import { releaseUnacceptedInvite } from "./unaccepted-invite";

/**
 * Seller self-registration.
 *
 * Until this service existed the only way a SellerProfile came into being was
 * the pilot-catalog upsert: a supplier who clicked "Become a seller" had
 * nowhere to go. This is the one write path that turns an applicant into an
 * owner login plus a seller organisation under review.
 *
 * `registerSeller` takes the password already hashed. Hashing is the caller's
 * job (the route pays the bcrypt cost before it knows whether the address is
 * taken, so the response time cannot betray membership) and is done through
 * `hashSellerPassword` below: bcryptjs is a dependency of this package and of
 * @avenick/auth — whose credentials provider is what will later compare the
 * hash — but not of the seller app, so the app cannot import it directly.
 * bcryptjs already ships in every portal's middleware bundle via that
 * provider; unlike the pilot-catalog importer this module pulls in no
 * node:crypto, which is what keeps it safe to re-export from the barrel.
 */

/**
 * The bcrypt cost the credentials provider expects (packages/auth/src/config.ts
 * compares against whatever cost is encoded in the hash, so this only has to
 * match what the other registration routes spend: cost 12).
 */
const PASSWORD_HASH_COST = 12;

/** Hash a plaintext password the way every other registration route does. */
export function hashSellerPassword(password: string): Promise<string> {
  return bcrypt.hash(password, PASSWORD_HASH_COST);
}

/** Which unique column an application collided with. */
export type SellerRegistrationConflictField = "email" | "crNumber" | "phone";

/**
 * Thrown instead of leaking Prisma's P2002 upward. The caller decides what to
 * say for each field — an email collision must be answered neutrally, a CR
 * collision may be named — so the field, not a message, is the contract.
 */
export class SellerRegistrationConflictError extends Error {
  readonly field: SellerRegistrationConflictField;

  constructor(field: SellerRegistrationConflictField) {
    super(`Seller registration conflict: ${field}`);
    this.name = "SellerRegistrationConflictError";
    this.field = field;
  }
}

const CONFLICT_FIELDS: readonly SellerRegistrationConflictField[] = ["email", "crNumber", "phone"];

/**
 * Structural check for the route layer. `instanceof` is the usual answer, but
 * a bundler that reaches this package by two paths would hand the app a
 * second copy of the class; the name and field are stable whichever copy threw.
 */
export function isSellerRegistrationConflictError(error: unknown): error is SellerRegistrationConflictError {
  if (error instanceof SellerRegistrationConflictError) return true;
  if (!error || typeof error !== "object") return false;
  const candidate = error as { name?: unknown; field?: unknown };
  return (
    candidate.name === "SellerRegistrationConflictError" &&
    CONFLICT_FIELDS.includes(candidate.field as SellerRegistrationConflictField)
  );
}

/**
 * Structurally identical to `RegisterSellerInput` from @avenick/types plus the
 * hash. It is declared here rather than imported because @avenick/types
 * already depends on this package for its enum type-proofs; importing it back
 * would make the dependency circular.
 */
export interface SellerRegistrationInput {
  businessNameEn: string;
  businessNameAr?: string;
  crNumber: string;
  vatNumber?: string;
  type: SellerType;
  country: Country;
  city: string;
  description?: string;
  firstName: string;
  lastName: string;
  email: string;
  phone?: string;
  language: Language;
  passwordHash: string;
  /** The Terms version the applicant accepted on their own behalf. */
  termsVersion: string;
}

export interface SellerRegistrationResult {
  userId: string;
  sellerId: string;
}

/** Turn an optional, possibly blank, string into a stored value or null. */
function nullableText(value: string | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

/**
 * Map a Prisma unique-constraint violation onto the field that caused it.
 * `meta.target` is the list of columns in the violated index; the only unique
 * columns reachable from this transaction are User.email, User.phone and
 * SellerProfile.crNumber (SellerProfile.userId cannot collide with a user
 * created in the same transaction).
 */
function conflictFieldFrom(error: unknown): SellerRegistrationConflictField | null {
  if (!error || typeof error !== "object" || (error as { code?: string }).code !== "P2002") return null;
  const target = (error as { meta?: { target?: unknown } }).meta?.target;
  const columns = Array.isArray(target) ? target.map(String) : typeof target === "string" ? [target] : [];
  if (columns.includes("email")) return "email";
  if (columns.includes("crNumber")) return "crNumber";
  if (columns.includes("phone")) return "phone";
  return null;
}

/**
 * Create the owner login, the seller organisation and the audit row in one
 * transaction, so a failure on the profile (a CR number already registered)
 * cannot leave an orphaned owner whose retry then fails on the email.
 *
 * The user is created ACTIVE on purpose: login only checks User.status, and a
 * seller under review must be able to sign in to see that they are under
 * review (/pending). What they cannot do is trade — that is gated by
 * SellerProfile.status, which starts at PENDING_REVIEW and only admin approval
 * (approveSeller) moves to ACTIVE.
 *
 * Order of checks matters for privacy. The CR and phone collisions are decided
 * BEFORE the row that carries the email is inserted, so whether the caller
 * answers "CR already registered" or "phone already registered" never depends
 * on whether the email is known. If the email were tested first, submitting a
 * known CR alongside a candidate address would reveal that address's
 * membership by which answer came back.
 */
export async function registerSeller(input: SellerRegistrationInput): Promise<SellerRegistrationResult> {
  const email = input.email.trim().toLowerCase();
  const crNumber = input.crNumber.trim();
  const phone = nullableText(input.phone);

  try {
    return await db.$transaction(async (tx) => {
      const existingCr = await tx.sellerProfile.findUnique({ where: { crNumber }, select: { id: true } });
      if (existingCr) throw new SellerRegistrationConflictError("crNumber");

      if (phone) {
        const existingPhone = await tx.user.findUnique({ where: { phone }, select: { id: true } });
        if (existingPhone) throw new SellerRegistrationConflictError("phone");
      }

      // After the two checks above, so the answer to them never depends on the
      // address. An unaccepted invitation does not hold it.
      if (!(await releaseUnacceptedInvite(tx, email))) throw new SellerRegistrationConflictError("email");

      const user = await tx.user.create({
        data: {
          email,
          passwordHash: input.passwordHash,
          firstName: input.firstName.trim(),
          lastName: input.lastName.trim(),
          phone,
          role: "SELLER_OWNER",
          status: "ACTIVE",
          language: input.language,
          termsVersion: input.termsVersion,
          termsAcceptedAt: new Date(),
        },
        select: { id: true },
      });

      const seller = await tx.sellerProfile.create({
        data: {
          userId: user.id,
          businessNameEn: input.businessNameEn.trim(),
          businessNameAr: nullableText(input.businessNameAr),
          crNumber,
          vatNumber: nullableText(input.vatNumber),
          type: input.type,
          country: input.country,
          city: input.city.trim(),
          description: nullableText(input.description),
          status: "PENDING_REVIEW",
        },
        select: { id: true, status: true },
      });

      // The applicant is the actor: nobody else touched this row yet, and the
      // admin queue reads this entry as "when did the application arrive".
      await tx.auditLog.create({
        data: {
          actorId: user.id,
          sellerId: seller.id,
          entityType: "SellerProfile",
          entityId: seller.id,
          action: AuditAction.CREATE,
          after: { status: seller.status },
        },
      });

      return { userId: user.id, sellerId: seller.id };
    });
  } catch (error) {
    if (isSellerRegistrationConflictError(error)) throw error;
    // Two applications for the same new email, CR or phone can both pass the
    // reads above; the loser surfaces here as P2002 and must be reported as
    // the same conflict the pre-check would have found.
    const field = conflictFieldFrom(error);
    if (field) throw new SellerRegistrationConflictError(field);
    throw error;
  }
}

// ─── ADMIN-CREATED SELLER ACCOUNTS ───────────────────────────────────────────
//
// Self-registration is not how most suppliers actually arrive. A trade platform
// signs a distributor in a meeting, and somebody on the platform side then has
// to put them into the system — which, until this existed, nobody could do:
// approveSeller and rejectSeller could only DECIDE an application that the
// supplier had already filed themselves, so the admin Sellers page could list
// and judge sellers but never create one.
//
// This is that path. It differs from registerSeller in three deliberate ways.
//
//   1. The actor is an administrator, re-resolved and locked inside the
//      transaction (requireCurrentAdminActor), exactly like every other admin
//      decision. A revoked admin cannot ride a stale form.
//   2. It may open the account ACTIVE, skipping the review queue — but only for
//      a SUPER_ADMIN. An ADMIN can create the organisation and put it in the
//      queue; only the higher role can wave a seller straight into trading.
//      Creating and approving are separate authorities, and one person holding
//      both should be a deliberate grant rather than a side effect of a new
//      form.
//   3. An email collision is NAMED. registerSeller must answer a collision
//      neutrally because it is public and would otherwise be a membership
//      oracle for any address on the internet. This caller is a signed-in
//      administrator who is entitled to know that the address is taken, and
//      hiding it from them would only produce a confusing failure.

/** What an administrator may set that a self-registering applicant may not. */
export interface AdminSellerCreationInput extends Omit<SellerRegistrationInput, "passwordHash" | "termsVersion"> {
  /**
   * Null only for an emailed setup invitation. A null-password identity cannot
   * authenticate through credentials; createSellerAccount refuses it unless a
   * delivery callback succeeds inside the same transaction.
   */
  passwordHash: string | null;
  /**
   * The status the organisation opens in. PENDING_REVIEW puts it in the same
   * queue a self-registration lands in; ACTIVE lets it trade at once and
   * requires SUPER_ADMIN.
   */
  status?: Extract<SellerStatus, "PENDING_REVIEW" | "ACTIVE">;
  /** Commercial terms. Omitted values keep the schema defaults. */
  tier?: SellerTier;
  /** Percent, 0–100. The column is Decimal(5,2). */
  commissionRate?: number;
}

export interface AdminSellerCreationResult extends SellerRegistrationResult {
  status: SellerStatus;
  delivery?: AdminSellerInvitationDelivery;
  /** False means provider acceptance succeeded but its receipt remains PENDING in the audit row. */
  auditFinalized?: boolean;
}

export interface AdminSellerInvitationCandidate extends SellerRegistrationResult {
  ownerEmail: string;
  ownerName: string;
  businessName: string;
  language: Language;
  passwordHash: null;
}

export interface AdminSellerInvitationDelivery {
  /** Provider acceptance identifier; delivery to the final inbox is asynchronous. */
  providerMessageId: string;
}

export interface AdminSellerCreationOptions {
  /**
   * Runs after the creation transaction commits. A rejection triggers a
   * compare-and-delete compensation transaction; an accepted message never
   * waits inside an interactive database transaction.
   */
  deliverInvitation?: (
    candidate: AdminSellerInvitationCandidate,
  ) => Promise<AdminSellerInvitationDelivery>;
}

export class SellerInvitationRollbackError extends Error {
  constructor() {
    super("Invitation delivery failed and the pending seller shell could not be rolled back safely");
    this.name = "SellerInvitationRollbackError";
  }
}

export async function retrySellerInvitation(
  sellerId: string,
  actorId: string,
  deliverInvitation: (
    candidate: AdminSellerInvitationCandidate,
  ) => Promise<AdminSellerInvitationDelivery>,
): Promise<AdminSellerInvitationDelivery> {
  const candidate = await db.$transaction(async (tx) => {
    await requireCurrentAdminActor(tx, actorId);
    await lockSellerCommercialRows(tx, [sellerId]);
    const seller = await tx.sellerProfile.findUnique({
      where: { id: sellerId },
      select: {
        id: true,
        status: true,
        businessNameEn: true,
        user: { select: { id: true, email: true, firstName: true, passwordHash: true, role: true, language: true, deletedAt: true } },
      },
    });
    if (
      !seller || seller.status !== "PENDING_REVIEW" || seller.user.role !== "SELLER_OWNER" ||
      seller.user.deletedAt || seller.user.passwordHash !== null
    ) {
      throw new Error("Only a pending seller owner who has not set a password can receive a setup invitation");
    }
    const createAudit = await tx.auditLog.findFirst({
      where: { sellerId, entityType: "SellerProfile", entityId: sellerId, action: AuditAction.CREATE },
      orderBy: { createdAt: "asc" },
      select: { id: true, after: true },
    });
    if (!createAudit) throw new Error("The seller has no auditable invitation origin");
    return {
      userId: seller.user.id,
      sellerId: seller.id,
      ownerEmail: seller.user.email,
      ownerName: seller.user.firstName,
      businessName: seller.businessNameEn,
      language: seller.user.language,
      passwordHash: null as null,
      auditId: createAudit.id,
      auditAfter: createAudit.after,
    };
  });

  let delivery: AdminSellerInvitationDelivery;
  try {
    delivery = await deliverInvitation(candidate);
  } catch (error) {
    await db.auditLog.create({
      data: {
        actorId,
        sellerId,
        entityType: "SellerInvitation",
        entityId: sellerId,
        action: AuditAction.UPDATE,
        after: { invitationDelivery: "RETRY_FAILED" },
      },
    }).catch(() => undefined);
    throw error;
  }

  const prior = candidate.auditAfter && typeof candidate.auditAfter === "object" && !Array.isArray(candidate.auditAfter)
    ? candidate.auditAfter as Record<string, unknown>
    : {};
  await db.$transaction([
    db.auditLog.update({
      where: { id: candidate.auditId },
      data: { after: { ...prior, invitationDelivery: "PROVIDER_ACCEPTED", invitationProviderMessageId: delivery.providerMessageId } },
    }),
    db.auditLog.create({
      data: {
        actorId,
        sellerId,
        entityType: "SellerInvitation",
        entityId: sellerId,
        action: AuditAction.UPDATE,
        after: { invitationDelivery: "RESENT", invitationProviderMessageId: delivery.providerMessageId },
      },
    }),
  ]);
  return delivery;
}

/**
 * Create a seller organisation and its owner login on an administrator's
 * authority, in one transaction with the audit entry that records who did it.
 */
export async function createSellerAccount(
  input: AdminSellerCreationInput,
  actorId: string,
  options: AdminSellerCreationOptions = {},
): Promise<AdminSellerCreationResult> {
  const email = input.email.trim().toLowerCase();
  const crNumber = input.crNumber.trim();
  const phone = nullableText(input.phone);
  const status: SellerStatus = input.status ?? "PENDING_REVIEW";

  if (input.passwordHash === null && status === "ACTIVE") {
    throw new Error("An ACTIVE seller owner must already have a password credential");
  }
  if (input.passwordHash === null && !options.deliverInvitation) {
    throw new Error("Invitation delivery is required for a null-password seller owner");
  }

  if (input.commissionRate !== undefined) {
    // Guarded here as well as at the form: this is the number every settlement
    // for this seller is computed from, and Decimal(5,2) would silently accept
    // a value the business never intends.
    if (!Number.isFinite(input.commissionRate) || input.commissionRate < 0 || input.commissionRate > 100) {
      throw new Error("Commission rate must be a percentage between 0 and 100");
    }
  }

  try {
    const created = await db.$transaction(async (tx) => {
      // Opening an account ACTIVE skips the review queue entirely, so it is
      // held to the higher role. Creating one for the queue is ordinary admin
      // work.
      await requireCurrentAdminActor(tx, actorId, status === "ACTIVE" ? "SUPER_ADMIN" : undefined);

      const existingCr = await tx.sellerProfile.findUnique({ where: { crNumber }, select: { id: true } });
      if (existingCr) throw new SellerRegistrationConflictError("crNumber");

      const existingEmail = await tx.user.findUnique({ where: { email }, select: { id: true } });
      if (existingEmail) throw new SellerRegistrationConflictError("email");

      if (phone) {
        const existingPhone = await tx.user.findUnique({ where: { phone }, select: { id: true } });
        if (existingPhone) throw new SellerRegistrationConflictError("phone");
      }

      const user = await tx.user.create({
        data: {
          email,
          passwordHash: input.passwordHash,
          firstName: input.firstName.trim(),
          lastName: input.lastName.trim(),
          phone,
          role: "SELLER_OWNER",
          status: "ACTIVE",
          language: input.language,
        },
        select: { id: true },
      });

      const seller = await tx.sellerProfile.create({
        data: {
          userId: user.id,
          businessNameEn: input.businessNameEn.trim(),
          businessNameAr: nullableText(input.businessNameAr),
          crNumber,
          vatNumber: nullableText(input.vatNumber),
          type: input.type,
          country: input.country,
          city: input.city.trim(),
          description: nullableText(input.description),
          status,
          ...(input.tier ? { tier: input.tier } : {}),
          ...(input.commissionRate !== undefined ? { commissionRate: new Prisma.Decimal(input.commissionRate) } : {}),
        },
        select: { id: true, status: true, tier: true, commissionRate: true },
      });

      // The administrator is the actor, not the seller — this row is what makes
      // an admin-created account distinguishable from a self-registration in
      // the audit trail, which matters when asking later why a seller was
      // trading without ever appearing in the queue.
      const audit = await tx.auditLog.create({
        data: {
          actorId,
          sellerId: seller.id,
          entityType: "SellerProfile",
          entityId: seller.id,
          action: AuditAction.CREATE,
          after: {
            status: seller.status,
            tier: seller.tier,
            commissionRate: seller.commissionRate.toString(),
            ownerUserId: user.id,
            createdBy: "admin",
            openedWithoutReview: seller.status === "ACTIVE",
            invitationDelivery: input.passwordHash === null ? "PENDING" : "NOT_REQUIRED",
          },
        },
        select: { id: true, after: true },
      });

      return {
        userId: user.id,
        sellerId: seller.id,
        status: seller.status,
        auditId: audit.id,
        auditAfter: audit.after,
      };
    });

    if (input.passwordHash !== null) {
      return { userId: created.userId, sellerId: created.sellerId, status: created.status };
    }

    let delivery: AdminSellerInvitationDelivery;
    try {
      delivery = await options.deliverInvitation!({
        userId: created.userId,
        sellerId: created.sellerId,
        ownerEmail: email,
        ownerName: input.firstName.trim(),
        businessName: input.businessNameEn.trim(),
        language: input.language,
        passwordHash: null,
      });
    } catch (deliveryError) {
      try {
        await db.$transaction(async (tx) => {
          await lockUserCommerceRows(tx, [actorId, created.userId]);
          await lockSellerCommercialRows(tx, [created.sellerId]);
          const [seller, owner, audit] = await Promise.all([
            tx.sellerProfile.findUnique({
              where: { id: created.sellerId },
              select: { id: true, userId: true, status: true },
            }),
            tx.user.findUnique({
              where: { id: created.userId },
              select: { id: true, role: true, passwordHash: true },
            }),
            tx.auditLog.findUnique({
              where: { id: created.auditId },
              select: { id: true, actorId: true, sellerId: true },
            }),
          ]);
          if (
            !seller || seller.userId !== created.userId || seller.status !== "PENDING_REVIEW" ||
            !owner || owner.role !== "SELLER_OWNER" || owner.passwordHash !== null ||
            !audit || audit.actorId !== actorId || audit.sellerId !== created.sellerId
          ) {
            throw new Error("Seller invitation state changed before compensation");
          }
          await tx.auditLog.delete({ where: { id: created.auditId } });
          await tx.sellerProfile.delete({ where: { id: created.sellerId } });
          await tx.user.delete({ where: { id: created.userId } });
          await tx.auditLog.create({
            data: {
              actorId,
              entityType: "SellerInvitation",
              entityId: created.sellerId,
              action: AuditAction.DELETE,
              after: {
                result: "ROLLED_BACK",
                reason: "DELIVERY_FAILED",
                ownerUserId: created.userId,
              },
            },
          });
        });
      } catch {
        throw new SellerInvitationRollbackError();
      }
      throw deliveryError;
    }

    let auditFinalized = true;
    try {
      const prior = created.auditAfter && typeof created.auditAfter === "object" && !Array.isArray(created.auditAfter)
        ? created.auditAfter as Record<string, unknown>
        : {};
      await db.auditLog.update({
        where: { id: created.auditId },
        data: {
          after: {
            ...prior,
            invitationDelivery: "PROVIDER_ACCEPTED",
            invitationProviderMessageId: delivery.providerMessageId,
          },
        },
      });
    } catch {
      // Delivery already happened and cannot be rolled back. Preserve the live
      // setup link and the PENDING audit row instead of deleting a usable shell.
      auditFinalized = false;
    }
    return {
      userId: created.userId,
      sellerId: created.sellerId,
      status: created.status,
      delivery,
      auditFinalized,
    };
  } catch (error) {
    if (isSellerRegistrationConflictError(error)) throw error;
    const field = conflictFieldFrom(error);
    if (field) throw new SellerRegistrationConflictError(field);
    throw error;
  }
}
