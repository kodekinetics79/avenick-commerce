import { describe, expect, it } from "vitest";
import {
  companyOrderScope,
  personalOrderScope,
  readableOrderScope,
} from "../order-access";

describe("order account segregation", () => {
  it("keeps the individual ledger limited to non-company B2C orders", () => {
    expect(personalOrderScope("buyer-1")).toEqual({
      userId: "buyer-1",
      type: "B2C",
      companyId: null,
    });
  });

  it("scopes the company ledger to the commercial owner, not the placing member", () => {
    expect(companyOrderScope("company-1")).toEqual({
      companyId: "company-1",
      type: "B2B",
    });
  });

  it("lets another authorised company member read company details without widening personal access", () => {
    expect(readableOrderScope("member-2", "company-1")).toEqual({
      OR: [
        { userId: "member-2", type: "B2C", companyId: null },
        { companyId: "company-1", type: "B2B" },
      ],
    });
  });

  it("does not add a company branch when durable membership is absent", () => {
    expect(readableOrderScope("buyer-1", null)).toEqual({
      OR: [{ userId: "buyer-1", type: "B2C", companyId: null }],
    });
  });
});
