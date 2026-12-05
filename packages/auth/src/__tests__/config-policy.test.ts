import { describe, expect, it } from "vitest";
import { sessionBeyondAbsoluteLifetime, sessionMaxAgeSeconds } from "../session-policy";

describe("portal session policy", () => {
  it("limits the privileged admin portal to twelve hours", () => {
    expect(sessionMaxAgeSeconds("admin")).toBe(12 * 60 * 60);
  });

  it("keeps customer and seller continuity at thirty days", () => {
    expect(sessionMaxAgeSeconds("customer")).toBe(30 * 24 * 60 * 60);
    expect(sessionMaxAgeSeconds("seller")).toBe(30 * 24 * 60 * 60);
  });

  it("ends an admin session twelve hours after credentials were presented", () => {
    const authAt = 1_800_000_000;
    expect(sessionBeyondAbsoluteLifetime("admin", authAt, authAt + 12 * 60 * 60 - 1)).toBe(false);
    expect(sessionBeyondAbsoluteLifetime("admin", authAt, authAt + 12 * 60 * 60)).toBe(true);
    expect(sessionBeyondAbsoluteLifetime("admin", null, authAt)).toBe(true);
  });

  it("does not impose the admin absolute cutoff on customer or seller sessions", () => {
    const authAt = 1_800_000_000;
    expect(sessionBeyondAbsoluteLifetime("customer", authAt, authAt + 40 * 24 * 60 * 60)).toBe(
      false,
    );
    expect(sessionBeyondAbsoluteLifetime("seller", authAt, authAt + 40 * 24 * 60 * 60)).toBe(false);
  });
});
