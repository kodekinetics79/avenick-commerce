import { afterEach, describe, expect, it } from "vitest";
import {
  mintPasswordResetToken,
  verifyPasswordResetToken,
} from "../password-reset-token";
const NOW = Date.parse("2026-12-05T18:00:00.000Z");
const CUSTOMER_RESET_MODULE = "../../../../apps/customer/src/lib/password-reset";

async function customerResetModule(): Promise<{
  mintPasswordResetToken: typeof mintPasswordResetToken;
  verifyPasswordResetToken: typeof verifyPasswordResetToken;
}> {
  // Runtime compatibility proof without adding customer application source to
  // the auth package's TypeScript project/rootDir.
  return import(/* @vite-ignore */ CUSTOMER_RESET_MODULE);
}

describe("shared password-setup token compatibility", () => {
  afterEach(() => {
    delete process.env.AUTH_SECRET;
    delete process.env.NEXTAUTH_SECRET;
  });

  it("mints a null-password setup token the existing customer redeemer accepts", async () => {
    process.env.AUTH_SECRET = "seller-setup-test-secret-long-enough";
    const token = mintPasswordResetToken({ uid: "seller-owner-1", passwordHash: null }, NOW);
    const { verifyPasswordResetToken: verifyCustomerToken } = await customerResetModule();

    expect(verifyCustomerToken(token, NOW)).toMatchObject({
      ok: true,
      payload: { uid: "seller-owner-1" },
    });
  });

  it("accepts tokens minted by the existing customer reset request flow", async () => {
    process.env.AUTH_SECRET = "seller-setup-test-secret-long-enough";
    const { mintPasswordResetToken: mintCustomerToken } = await customerResetModule();
    const token = mintCustomerToken({ uid: "seller-owner-2", passwordHash: null }, NOW);

    expect(verifyPasswordResetToken(token, NOW)).toMatchObject({
      ok: true,
      payload: { uid: "seller-owner-2" },
    });
  });

  it("fails closed when no signing secret is configured", () => {
    expect(() => mintPasswordResetToken({ uid: "seller-owner-3", passwordHash: null }, NOW))
      .toThrow(/signing secret/i);
  });
});
