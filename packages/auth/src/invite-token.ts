import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { resolveAppSecret } from "./app-secret";

export const INVITE_TTL_SECONDS = 7 * 24 * 60 * 60;
export const INVITE_ACCEPT_PAGE_PATH = "/auth/accept-invite";

const FINGERPRINT_HEX_CHARS = 16;
const KEY_DOMAIN = "avenick:invite-token:v1";

const PayloadSchema = z.object({
  v: z.literal(1),
  p: z.literal("invite"),
  uid: z.string().min(1).max(64),
  exp: z.number().int().positive(),
  hf: z.string().regex(new RegExp(`^[0-9a-f]{${FINGERPRINT_HEX_CHARS}}$`)),
});

export type InvitePayload = z.infer<typeof PayloadSchema>;
export type InviteTokenRejection = "no-secret" | "malformed" | "signature" | "expired";
export type InviteTokenVerification =
  | { ok: true; payload: InvitePayload }
  | { ok: false; reason: InviteTokenRejection };

export class InviteTokenSecretMissingError extends Error {
  constructor() {
    super("Invite signing secret is not configured (INVITE_TOKEN_SECRET, AUTH_SECRET or NEXTAUTH_SECRET)");
    this.name = "InviteTokenSecretMissingError";
  }
}

export function inviteTtlLabel(ttlSeconds: number = INVITE_TTL_SECONDS): string {
  const unit = (count: number, name: string) => `${count} ${name}${count === 1 ? "" : "s"}`;
  if (ttlSeconds % 86_400 === 0) return unit(ttlSeconds / 86_400, "day");
  if (ttlSeconds % 3600 === 0) return unit(ttlSeconds / 3600, "hour");
  if (ttlSeconds % 60 === 0) return unit(ttlSeconds / 60, "minute");
  return unit(ttlSeconds, "second");
}

function passwordHashFingerprint(passwordHash: string | null | undefined): string {
  return createHash("sha256")
    .update(passwordHash ?? "none", "utf8")
    .digest("hex")
    .slice(0, FINGERPRINT_HEX_CHARS);
}

/** Shared by the portals that mint invitations and the one that accepts them. */
const resolveInviteSecret = () => process.env.INVITE_TOKEN_SECRET?.trim() || resolveAppSecret();

function inviteSigningKey(secret: string): Buffer {
  return createHmac("sha256", secret).update(KEY_DOMAIN, "utf8").digest();
}

function sign(secret: string, payload: Buffer): Buffer {
  return createHmac("sha256", inviteSigningKey(secret)).update(payload).digest();
}

export function mintInviteToken(
  input: { uid: string; passwordHash: string | null | undefined },
  nowMs: number = Date.now(),
): string {
  const secret = resolveInviteSecret();
  if (!secret) throw new InviteTokenSecretMissingError();

  const payload: InvitePayload = {
    v: 1,
    p: "invite",
    uid: input.uid,
    exp: Math.floor(nowMs / 1000) + INVITE_TTL_SECONDS,
    hf: passwordHashFingerprint(input.passwordHash),
  };
  const payloadBytes = Buffer.from(JSON.stringify(payload), "utf8");
  return `${payloadBytes.toString("base64url")}.${sign(secret, payloadBytes).toString("base64url")}`;
}

export function verifyInviteToken(token: string, nowMs: number = Date.now()): InviteTokenVerification {
  const secret = resolveInviteSecret();
  if (!secret) return { ok: false, reason: "no-secret" };
  if (typeof token !== "string" || token.length > 4096) return { ok: false, reason: "malformed" };

  const parts = token.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return { ok: false, reason: "malformed" };
  if (!/^[A-Za-z0-9_-]+$/.test(parts[0]) || !/^[A-Za-z0-9_-]+$/.test(parts[1])) {
    return { ok: false, reason: "malformed" };
  }

  const payloadBytes = Buffer.from(parts[0], "base64url");
  const presented = Buffer.from(parts[1], "base64url");
  const expected = sign(secret, payloadBytes);
  if (presented.length !== expected.length || !timingSafeEqual(presented, expected)) {
    return { ok: false, reason: "signature" };
  }

  let json: unknown;
  try {
    json = JSON.parse(payloadBytes.toString("utf8"));
  } catch {
    return { ok: false, reason: "malformed" };
  }
  const parsed = PayloadSchema.safeParse(json);
  if (!parsed.success) return { ok: false, reason: "malformed" };
  if (parsed.data.exp <= Math.floor(nowMs / 1000)) return { ok: false, reason: "expired" };
  return { ok: true, payload: parsed.data };
}
