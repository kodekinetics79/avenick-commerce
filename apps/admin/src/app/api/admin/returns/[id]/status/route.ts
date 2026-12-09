import { auth } from "@/lib/auth-instance";
import { guarded, jsonOk, ApiError, ADMIN_ROLES } from "@avenick/auth";
import { setReturnStatus, ReturnStatus } from "@avenick/database";
import { z } from "zod";
import { readJsonBodyResult } from "@avenick/auth/rate-limit";

const BodySchema = z.object({
  status: z.nativeEnum(ReturnStatus),
  resolution: z.string().trim().max(500).optional(),
  refundAmount: z.number().positive().optional(),
  refundReference: z.string().trim().min(3).max(160).optional(),
});

export const PATCH = guarded({ auth, roles: ADMIN_ROLES }, async ({ req, params, userId }) => {
  const bodyResult = await readJsonBodyResult(req, { maxBytes: 16 * 1024, maxArrayItems: 10, maxTotalNodes: 100 });
  if (!bodyResult.ok) throw new ApiError(bodyResult.error, bodyResult.status);
  const body = BodySchema.parse(bodyResult.data);

  try {
    const ret = await setReturnStatus({
      returnId: params.id,
      status: body.status,
      actorId: userId,
      resolution: body.resolution,
      refundAmount: body.refundAmount,
      refundReference: body.refundReference,
    });
    return jsonOk({ id: ret.id, status: ret.status });
  } catch (e) {
    const message = e instanceof Error ? e.message : "Failed to update return";
    if (/not found/i.test(message)) throw new ApiError(message, 404);
    if (/cannot move|refund amount|refund reference/i.test(message)) throw new ApiError(message, 409);
    throw e;
  }
});
