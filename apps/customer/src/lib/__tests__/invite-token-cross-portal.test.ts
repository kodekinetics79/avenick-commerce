import { afterEach, describe, expect, it, vi } from "vitest";
import { mintInviteToken as mintFromSeller } from "@avenick/auth/invite-token";
import { verifyInviteToken as verifyOnCustomer } from "../invite-token";

// Seller and admin mint invitations; the customer portal accepts them. Each
// portal owns its own login secret, so the invite key has its own variable.
const NOW = Date.UTC(2026, 0, 1);
const env = (auth: string, invite: string) => {
  vi.stubEnv("AUTH_SECRET", auth);
  vi.stubEnv("NEXTAUTH_SECRET", "");
  vi.stubEnv("INVITE_TOKEN_SECRET", invite);
};

describe("invitations across portals", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("accepts an invitation when only INVITE_TOKEN_SECRET is shared", () => {
    env("seller-login-secret-long-enough", "shared-invite-secret-long-enough");
    const token = mintFromSeller({ uid: "cinvitee0000001", passwordHash: null }, NOW);
    env("customer-login-secret-long-enough", "shared-invite-secret-long-enough");
    expect(verifyOnCustomer(token, NOW).ok).toBe(true);
  });

  it("does not accept a login-secret signature once an invite secret is set", () => {
    env("one-login-secret-long-enough", "");
    const token = mintFromSeller({ uid: "cinvitee0000001", passwordHash: null }, NOW);
    env("one-login-secret-long-enough", "shared-invite-secret-long-enough");
    expect(verifyOnCustomer(token, NOW)).toEqual({ ok: false, reason: "signature" });
  });
});
