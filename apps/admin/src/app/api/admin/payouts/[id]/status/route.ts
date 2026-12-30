import { auth } from "@/lib/auth-instance";
import { guarded, jsonOk, ApiError, ADMIN_ROLES } from "@avenick/auth";
import { setPayoutStatus, PayoutStatus } from "@avenick/database";
import { z } from "zod";
import { readJsonBodyResult } from "@avenick/auth/rate-limit";

const BodySchema = z.object({
  status: z.nativeEnum(PayoutStatus),
  reference: z.string().trim().max(120).optional(),
});

export const PATCH = guarded({ auth, roles: ADMIN_ROLES }, async ({ req, params, userId }) => {
  const bodyResult = await readJsonBodyResult(req, { maxBytes: 16 * 1024, maxArrayItems: 10, maxTotalNodes: 100 });
  if (!bodyResult.ok) throw new ApiError(bodyResult.error, bodyResult.status);
  const body = BodySchema.parse(bodyResult.data);

  try {
    const payout = await setPayoutStatus({
      payoutId: params.id,
      status: body.status,
      actorId: userId,
      reference: body.reference,
    });
    // Starting a transfer can net refund debt, so the caller is told what to send.
    return jsonOk({ id: payout.id, status: payout.status, processedAt: payout.processedAt, amount: payout.amount });
  } catch (e) {
    const message = e instanceof Error ? e.message : "Failed to update payout";
    if (/not found/i.test(message)) throw new ApiError(message, 404);
    if (/cannot move|settlement reference|transfer reference|requires an actor|already settled|bank details|beneficiary|nothing left to pay|refund debt takes/i.test(message)) {
      throw new ApiError(message, 409);
    }
    throw e;
  }
});
