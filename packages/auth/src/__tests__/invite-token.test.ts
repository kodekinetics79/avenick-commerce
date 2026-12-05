import { describe, expect, it, vi } from "vitest";
import { INVITE_TTL_SECONDS, mintInviteToken, verifyInviteToken } from "../invite-token";

vi.mock("../app-secret", () => ({
  resolveAppSecret: () => "test-only-invite-secret-with-enough-entropy",
}));

describe("shared invitation tokens", () => {
  it("mints a token the customer verifier shape can authenticate", () => {
    const now = Date.UTC(2026, 11, 4);
    const token = mintInviteToken({ uid: "user_123", passwordHash: null }, now);
    const result = verifyInviteToken(token, now);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.payload.uid).toBe("user_123");
      expect(result.payload.exp).toBe(Math.floor(now / 1000) + INVITE_TTL_SECONDS);
    }
  });

  it("rejects tampering and expiry", () => {
    const now = Date.UTC(2026, 11, 4);
    const token = mintInviteToken({ uid: "user_123", passwordHash: null }, now);
    expect(verifyInviteToken(`${token.slice(0, -1)}x`, now).ok).toBe(false);
    expect(verifyInviteToken(token, now + INVITE_TTL_SECONDS * 1000).ok).toBe(false);
  });
});
