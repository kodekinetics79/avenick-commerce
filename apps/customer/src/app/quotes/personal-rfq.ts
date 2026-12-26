import { db, PUBLIC_CATALOG_SELLER, type UserRole } from "@avenick/database";

import { auth } from "@/lib/auth-instance";
import { isSessionRevoked, sessionIssuedAtSeconds } from "@avenick/auth/session-revocation";

const PERSONAL_BUYER_ROLES = new Set<UserRole>([
  "CONSUMER",
  "COMPANY_ADMIN",
  "COMPANY_BUYER",
  "COMPANY_APPROVER",
]);

/**
 * This route is deliberately buyer-scoped, even when the signed-in person is
 * also a member of a company. Company RFQs belong to /b2b; this surface never
 * reads or passes a company id to an RFQ service.
 */
export async function getPersonalRfqActor() {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return null;

  const user = await db.user.findUnique({
    where: { id: userId },
    select: { role: true, status: true, deletedAt: true, sessionsValidAfter: true },
  });
  if (
    !user ||
    user.status !== "ACTIVE" ||
    user.deletedAt ||
    !PERSONAL_BUYER_ROLES.has(user.role) ||
    isSessionRevoked(sessionIssuedAtSeconds(session), user.sessionsValidAfter)
  ) {
    return null;
  }
  return { userId };
}

const PRODUCT_ID = /^[A-Za-z0-9_-]{1,128}$/;

export type PersonalRfqProductSeed = {
  id: string;
  nameEn: string;
  sku: string;
  moq: number;
};

/** Resolve a catalogue seed on the server; URL text is never trusted as an RFQ item name. */
export async function getPersonalRfqProductSeed(value: unknown): Promise<PersonalRfqProductSeed | null> {
  if (typeof value !== "string" || !PRODUCT_ID.test(value)) return null;

  return db.product.findFirst({
    where: {
      id: value,
      deletedAt: null,
      status: "ACTIVE",
      isPubliclyDiscoverable: true,
      seller: PUBLIC_CATALOG_SELLER,
    },
    select: { id: true, nameEn: true, sku: true, moq: true },
  });
}
