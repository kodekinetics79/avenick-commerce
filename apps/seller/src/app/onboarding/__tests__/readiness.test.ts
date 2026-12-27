import { describe, expect, it } from "vitest";
import { hasPayoutDetails, missingProfileFieldKeys } from "../readiness";

describe("onboarding readiness", () => {
  it.each([
    null, {}, [], "configured", { updatedAt: "2026-12-26" },
    { iban: "AE070331234567890123456" },
    { iban: "AE070331234567890123456", bankName: "Bank", accountName: " " },
    { version: 2, ibanCiphertext: "encrypted" },
  ])("does not call partial or malformed payout data ready: %j", (details) => {
    expect(hasPayoutDetails(details)).toBe(false);
  });

  it("recognizes complete legacy payout details", () => {
    expect(hasPayoutDetails({ iban: "AE070331234567890123456", bankName: "Bank", accountName: "Supplier" })).toBe(true);
  });

  it("recognizes a complete encrypted payout envelope without decrypting private fields", () => {
    expect(hasPayoutDetails({
      version: 2, ibanCiphertext: "stored-iban", bankNameCiphertext: "stored-bank",
      accountNameCiphertext: "stored-account", updatedAt: "2026-12-26T00:00:00.000Z",
    })).toBe(true);
  });

  it("does not count a whitespace-only logo as a completed profile", () => {
    expect(missingProfileFieldKeys({ businessNameAr: "مورد", description: "Supplier", logo: "   " })).toEqual(["logo"]);
  });
});
