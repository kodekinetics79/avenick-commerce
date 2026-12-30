import { auth } from "@/lib/auth-instance";
import { ADMIN_ROLES, ApiError, guarded, jsonOk } from "@avenick/auth";
import { revealSellerBankDetails } from "@avenick/database";

export const dynamic = "force-dynamic";

/**
 * Show one seller's payout account to a platform admin who asked for it. POST
 * only: the answer is an audited act, not a resource to link to or cache.
 */
export const POST = guarded({ auth, roles: ADMIN_ROLES }, async ({ params, userId }) => {
  const details = await revealSellerBankDetails({ sellerId: params.id!, actorId: userId });
  if (!details) throw new ApiError("No readable bank details are on file for this seller", 404);
  const response = jsonOk(details);
  response.headers.set("Cache-Control", "no-store");
  return response;
});
