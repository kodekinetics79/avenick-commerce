import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { resolveAppSecret } from "./app-secret";

/**
 * Password-setup links deliberately use the existing customer reset contract:
 * that application owns the public reset page and redemption endpoint used by
 * every non-admin identity, including seller owners. Keep the wire format
 * byte-for-byte compatible with apps/customer/src/lib/password-reset.ts until
 * that implementation can consume this shared module directly.
 */
export const PASSWORD_RESET_TTL_SECONDS = 30 * 60;
const FINGERPRINT_HEX_CHARS = 16;

const PayloadSchema = z.object({
  v: z.literal(1),
  uid: z.string().min(1).max(64),
  exp: z.number().int().positive(),
  hf: z.string().regex(new RegExp(`^[0-9a-f]{${FINGERPRINT_HEX_CHARS}}$`)),
});

export type PasswordResetPayload = z.infer<typeof PayloadSchema>;
export type PasswordResetTokenVerification =
  | { ok: true; payload: PasswordResetPayload }
  | { ok: false; reason: "no-secret" | "malformed" | "signature" | "expired" };

export class PasswordResetTokenSecretMissingError extends Error {
  constructor() {
    super("Password reset signing secret is not configured (AUTH_SECRET or NEXTAUTH_SECRET)");
    this.name = "PasswordResetTokenSecretMissingError";
  }
}

export function passwordHashFingerprint(passwordHash: string | null | undefined): string {
  return createHash("sha256")
    .update(passwordHash ?? "none", "utf8")
    .digest("hex")
    .slice(0, FINGERPRINT_HEX_CHARS);
}

function sign(secret: string, payload: Buffer): Buffer {
  return createHmac("sha256", secret).update(payload).digest();
}

export function mintPasswordResetToken(
  input: { uid: string; passwordHash: string | null | undefined },
  nowMs: number = Date.now(),
): string {
  const secret = resolveAppSecret();
  if (!secret) throw new PasswordResetTokenSecretMissingError();
  const payload: PasswordResetPayload = {
    v: 1,
    uid: input.uid,
    exp: Math.floor(nowMs / 1000) + PASSWORD_RESET_TTL_SECONDS,
    hf: passwordHashFingerprint(input.passwordHash),
  };
  const bytes = Buffer.from(JSON.stringify(payload), "utf8");
  return `${bytes.toString("base64url")}.${sign(secret, bytes).toString("base64url")}`;
}

export function verifyPasswordResetToken(
  token: string,
  nowMs: number = Date.now(),
): PasswordResetTokenVerification {
  const secret = resolveAppSecret();
  if (!secret) return { ok: false, reason: "no-secret" };
  if (typeof token !== "string" || token.length > 4096) return { ok: false, reason: "malformed" };
  const parts = token.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return { ok: false, reason: "malformed" };
  if (!/^[A-Za-z0-9_-]+$/.test(parts[0]) || !/^[A-Za-z0-9_-]+$/.test(parts[1])) {
    return { ok: false, reason: "malformed" };
  }
  const bytes = Buffer.from(parts[0], "base64url");
  const presented = Buffer.from(parts[1], "base64url");
  const expected = sign(secret, bytes);
  if (presented.length !== expected.length || !timingSafeEqual(presented, expected)) {
    return { ok: false, reason: "signature" };
  }
  let json: unknown;
  try {
    json = JSON.parse(bytes.toString("utf8"));
  } catch {
    return { ok: false, reason: "malformed" };
  }
  const parsed = PayloadSchema.safeParse(json);
  if (!parsed.success) return { ok: false, reason: "malformed" };
  if (parsed.data.exp <= Math.floor(nowMs / 1000)) return { ok: false, reason: "expired" };
  return { ok: true, payload: parsed.data };
}
