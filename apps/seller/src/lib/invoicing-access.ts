import { requireSellerActionPermission } from "@/lib/auth";

export type InvoicingActor = { supplierKey: string; actorId: string; isOwner: boolean };

/**
 * Who is changing tax records. The invoicing services trust a seller's supplier
 * key with a named actor as that seller's own user, so only the seller's own
 * session may get here: never a platform account acting for the seller. No
 * support or impersonation session exists today; one that is added must be
 * refused here.
 */
export async function invoicingActor(): Promise<InvoicingActor | { refused: true }> {
  try {
    const { session, seller, userId, userRole } = await requireSellerActionPermission("settings.manage");
    const sessionRole = (session.user as { role?: string }).role;
    if (sessionRole !== "SELLER_OWNER" && sessionRole !== "SELLER_STAFF") return { refused: true };
    return { supplierKey: seller.id, actorId: userId, isOwner: userRole === "SELLER_OWNER" && userId === seller.userId };
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("Seller permission required")) return { refused: true };
    throw error;
  }
}
