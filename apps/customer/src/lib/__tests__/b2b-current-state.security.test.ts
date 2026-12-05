import { describe, expect, it } from "vitest";
import { isDurableB2BMember } from "../b2b-access";

const active = {
  role: "COMPANY_ADMIN",
  isActive: true,
  company: { status: "ACTIVE", deletedAt: null },
  user: { role: "CONSUMER", status: "ACTIVE", deletedAt: null },
};

describe("durable B2B authorization", () => {
  it("rejects revoked membership, company, user, and role state", () => {
    expect(isDurableB2BMember({ ...active, isActive: false })).toBe(false);
    expect(
      isDurableB2BMember({ ...active, company: { ...active.company, status: "SUSPENDED" } }),
    ).toBe(false);
    expect(isDurableB2BMember({ ...active, user: { ...active.user, status: "SUSPENDED" } })).toBe(
      false,
    );
    expect(isDurableB2BMember({ ...active, user: { ...active.user, role: "SELLER_OWNER" } })).toBe(
      false,
    );
  });

  it("accepts an active personal identity with scoped company authority", () => {
    expect(isDurableB2BMember(active)).toBe(true);
  });
});
