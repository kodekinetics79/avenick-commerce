"use server";

import { headers } from "next/headers";
import { z } from "zod";
import { checkRateLimit, clientIpFrom, RATE_LIMITS } from "@avenick/auth/rate-limit";
import { acceptSellerStaffInvitation, SellerStaffError } from "@avenick/database";
import { log } from "@avenick/observability";
import { RegisterSellerSchema, TERMS_VERSION } from "@avenick/types/schemas";

export type AcceptInviteResult =
  | { ok: true }
  | { ok: false; error: "invalid" | "unusable" | "rateLimited" | "failed"; fields?: string[] };

// The same account rules as every other sign-up, taken from the sign-up schema.
const Accept = z.object({
  token: z.string().max(200),
  firstName: z.string().trim().pipe(RegisterSellerSchema.shape.firstName),
  lastName: z.string().trim().pipe(RegisterSellerSchema.shape.lastName),
  password: RegisterSellerSchema.shape.password,
  language: RegisterSellerSchema.shape.language,
  acceptTerms: RegisterSellerSchema.shape.acceptTerms,
});

/** Public: the token is the only authority, so every dead link answers alike. */
export async function acceptInviteAction(input: unknown): Promise<AcceptInviteResult> {
  if (!(await checkRateLimit(RATE_LIMITS.inviteAccept, clientIpFrom(await headers()))).ok) {
    return { ok: false, error: "rateLimited" };
  }
  const parsed = Accept.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "invalid", fields: parsed.error.issues.map((issue) => String(issue.path[0])) };
  }
  const { acceptTerms: _accepted, ...account } = parsed.data;
  try {
    await acceptSellerStaffInvitation({ ...account, termsVersion: TERMS_VERSION });
    return { ok: true };
  } catch (error) {
    if (error instanceof SellerStaffError) {
      return { ok: false, error: error.code === "INVITE_UNUSABLE" ? "unusable" : "invalid" };
    }
    log.error("staff invitation accept failed", error, { scope: "invite.actions" });
    return { ok: false, error: "failed" };
  }
}
