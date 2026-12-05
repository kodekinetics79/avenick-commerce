import { auth } from "@/lib/auth-instance";
import { guarded, jsonOk, jsonErr, SELLER_ROLES, checkRateLimit, RATE_LIMITS } from "@avenick/auth";
import { generateDraft } from "@/lib/ai";
import { draftPermissionForKind } from "@/lib/ai-draft-policy";
import { getServerSellerContext, sellerHasPermission } from "@/lib/seller-server";
import { z } from "zod";
import { readJsonBodyResult } from "@avenick/auth/rate-limit";

const DraftSchema = z.object({
  kind: z.enum(["rfq", "listing"]),
  context: z.string().max(4000).default(""),
});

export const POST = guarded({ auth, roles: SELLER_ROLES }, async ({ req, userId, requestId }) => {
  const bodyResult = await readJsonBodyResult(req, { maxBytes: 16 * 1024, maxArrayItems: 10, maxTotalNodes: 100 });
  if (!bodyResult.ok) return jsonErr(bodyResult.error, bodyResult.status, requestId);
  const body = DraftSchema.parse(bodyResult.data);
  const context = await getServerSellerContext();
  if (!context) return jsonErr("Active seller membership required", 403, requestId);

  const requiredPermission = draftPermissionForKind(body.kind);
  if (!sellerHasPermission(context, requiredPermission)) {
    return jsonErr("Seller permission required", 403, requestId);
  }

  const rl = await checkRateLimit(RATE_LIMITS.aiDraft, userId);
  if (!rl.ok) {
    return jsonErr("Draft limit reached for this hour. Please try again later.", 429, requestId);
  }

  const result = await generateDraft(body.kind, body.context);
  return jsonOk(result);
});
