import type { Prisma } from "@avenick/database";

/**
 * Personal and company orders share one table but never one ledger.
 *
 * `userId` is the actor that placed an order. It is not the commercial owner of
 * a B2B order: that owner is `companyId`. Keeping these predicates here prevents
 * a page or API from accidentally treating every order placed by one person as
 * a personal order, or from hiding a company order from another authorised
 * member of the same company.
 */
export function personalOrderScope(userId: string): Prisma.OrderWhereInput {
  return {
    userId,
    type: "B2C",
    companyId: null,
  };
}

export function companyOrderScope(companyId: string): Prisma.OrderWhereInput {
  return {
    companyId,
    type: "B2B",
  };
}

/**
 * Detail access is the union of two explicit ownership models:
 *
 * - an individual may read only their own non-company B2C order;
 * - an active company member may read any B2B order owned by that company.
 *
 * `companyId` must come from the durable membership check in b2b-server.ts,
 * never from a URL, request body or order row supplied by the caller.
 */
export function readableOrderScope(
  userId: string,
  companyId?: string | null,
): Prisma.OrderWhereInput {
  return {
    OR: [
      personalOrderScope(userId),
      ...(companyId ? [companyOrderScope(companyId)] : []),
    ],
  };
}
