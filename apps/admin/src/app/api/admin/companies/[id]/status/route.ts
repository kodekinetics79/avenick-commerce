import { auth } from "@/lib/auth-instance";
import { guarded, jsonOk, ApiError, ADMIN_ROLES } from "@avenick/auth";
import { setCompanyStatus, CompanyStatus } from "@avenick/database";
import { z } from "zod";
import { readJsonBodyResult } from "@avenick/auth/rate-limit";

const BodySchema = z.object({
  status: z.nativeEnum(CompanyStatus),
  reason: z.string().trim().max(500).optional(),
});

export const PATCH = guarded({ auth, roles: ADMIN_ROLES }, async ({ req, params, userId }) => {
  const bodyResult = await readJsonBodyResult(req, { maxBytes: 16 * 1024, maxArrayItems: 10, maxTotalNodes: 100 });
  if (!bodyResult.ok) throw new ApiError(bodyResult.error, bodyResult.status);
  const body = BodySchema.parse(bodyResult.data);

  try {
    const company = await setCompanyStatus({
      companyId: params.id,
      status: body.status,
      actorId: userId,
      reason: body.reason,
    });
    return jsonOk({ id: company.id, status: company.status });
  } catch (e) {
    const message = e instanceof Error ? e.message : "Failed to update company status";
    if (/not found/i.test(message)) throw new ApiError(message, 404);
    if (e instanceof Error && e.name === "CompanyStatusDecisionError") {
      throw new ApiError(message, /reason is required/i.test(message) ? 400 : 409);
    }
    throw e;
  }
});
