import { auth } from "@/lib/auth-instance";
import { guarded, jsonOk, ApiError } from "@avenick/auth";
import { eraseUserData, UserRole } from "@avenick/database";
import { z } from "zod";
import { readJsonBodyResult } from "@avenick/auth/rate-limit";

// Erasure is destructive and irreversible; require an explicit confirmation
// token in the body so it can't be triggered by an accidental request.
const BodySchema = z.object({
  confirm: z.literal("ERASE"),
  reason: z.string().trim().max(500).optional(),
});

/**
 * GDPR/PDPL right-to-erasure (admin-initiated). Anonymises the subject and
 * strips PII while retaining statutorily-required transactional records. The
 * action is written to the audit trail (actor = the admin) by the service.
 */
export const POST = guarded(
  { auth, roles: [UserRole.SUPER_ADMIN] },
  async ({ req, params, userId, log }) => {
    const bodyResult = await readJsonBodyResult(req, { maxBytes: 16 * 1024, maxArrayItems: 10, maxTotalNodes: 100 });
    if (!bodyResult.ok) throw new ApiError(bodyResult.error, bodyResult.status);
    const body = BodySchema.parse(bodyResult.data);
    try {
      const result = await eraseUserData(params.id, userId, { requiredRole: "SUPER_ADMIN" });
      log.warn("data erasure executed", { subjectId: params.id, reason: body.reason });
      return jsonOk(result);
    } catch (e) {
      if (e instanceof Error && /No user/.test(e.message)) {
        throw new ApiError("User not found", 404);
      }
      if (e instanceof Error && /active platform administrator is required/.test(e.message)) {
        throw new ApiError("Forbidden", 403);
      }
      throw e;
    }
  },
);
