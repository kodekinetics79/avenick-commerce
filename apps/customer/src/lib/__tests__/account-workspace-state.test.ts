import { describe, expect, it } from "vitest";
import { projectAccountWorkspaceState } from "../account-workspace-state";

const company = {
  id: "company-1",
  nameEn: "Acme Industrial",
  nameAr: "أكمي الصناعية",
  status: "ACTIVE" as const,
  deletedAt: null,
};
const user = { role: "CONSUMER", status: "ACTIVE", deletedAt: null };
const membership = { role: "COMPANY_BUYER", isActive: true, company };

describe("account workspace state projection", () => {
  it("only projects a durable active membership as an active workspace", () => {
    expect(projectAccountWorkspaceState({ user, membership, joinRequest: null })).toEqual({
      state: "active",
      company: { id: "company-1", nameEn: "Acme Industrial", nameAr: "أكمي الصناعية" },
    });
  });

  it.each([
    [
      "a company awaiting verification",
      { ...company, status: "PENDING_VERIFICATION" as const },
      "pending",
    ],
    [
      "a company awaiting information",
      { ...company, status: "INFO_REQUESTED" as const },
      "info_requested",
    ],
    ["a rejected company", { ...company, status: "REJECTED" as const }, "rejected_or_suspended"],
  ] as const)("projects %s without opening its workspace", (_label, changedCompany, state) => {
    expect(
      projectAccountWorkspaceState({
        user,
        membership: { ...membership, company: changedCompany },
        joinRequest: null,
      }).state,
    ).toBe(state);
  });

  it("does not turn a pending join request into company authority", () => {
    expect(
      projectAccountWorkspaceState({
        user: { ...user, status: "PENDING" },
        membership: null,
        joinRequest: { status: "PENDING_ADMIN_APPROVAL", company },
      }),
    ).toMatchObject({ state: "pending", company: { id: "company-1" } });
  });

  it("surfaces revoked memberships and offers setup only when no company record exists", () => {
    expect(
      projectAccountWorkspaceState({
        user,
        membership: { ...membership, isActive: false },
        joinRequest: null,
      }).state,
    ).toBe("rejected_or_suspended");
    expect(projectAccountWorkspaceState({ user, membership: null, joinRequest: null })).toEqual({
      state: "no_company",
      company: null,
    });
  });
});
