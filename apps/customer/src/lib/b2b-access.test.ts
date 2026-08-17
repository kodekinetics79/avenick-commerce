import { describe, expect, it } from "vitest";
import { b2bAccessDenial, b2bAccessHttpStatus, b2bDashboardCapabilities, type B2BAccessSnapshot } from "./b2b-access";

const allowed: B2BAccessSnapshot = {
  memberActive: true,
  userStatus: "ACTIVE",
  userDeleted: false,
  companyStatus: "ACTIVE",
  companyDeleted: false,
};

describe("b2bAccessDenial", () => {
  it("allows an active member in an active company", () => {
    expect(b2bAccessDenial(allowed)).toBeUndefined();
  });

  it("allows a pending-verification company to finish onboarding", () => {
    expect(b2bAccessDenial({ ...allowed, companyStatus: "PENDING_VERIFICATION" })).toBeUndefined();
  });

  it.each([
    [{ memberActive: false }, "MEMBER_INACTIVE"],
    [{ userStatus: "SUSPENDED" }, "USER_INACTIVE"],
    [{ userDeleted: true }, "USER_INACTIVE"],
    [{ companyStatus: "SUSPENDED" }, "COMPANY_SUSPENDED"],
    [{ companyDeleted: true }, "COMPANY_DELETED"],
  ])("denies an ineligible workspace state", (patch, reason) => {
    expect(b2bAccessDenial({ ...allowed, ...patch })).toBe(reason);
  });
});

describe("B2B boundary policy", () => {
  it("maps authentication and workspace denials to stable HTTP classes", () => {
    expect(b2bAccessHttpStatus("UNAUTHENTICATED")).toBe(401);
    expect(b2bAccessHttpStatus("NO_MEMBERSHIP")).toBe(404);
    expect(b2bAccessHttpStatus("MEMBER_INACTIVE")).toBe(403);
    expect(b2bAccessHttpStatus("COMPANY_SUSPENDED")).toBe(403);
  });

  it("limits company financials and approvals to approver roles", () => {
    expect(b2bDashboardCapabilities("COMPANY_BUYER")).toEqual({ canApprove: false, canViewCompanyFinancials: false });
    expect(b2bDashboardCapabilities("COMPANY_APPROVER")).toEqual({ canApprove: true, canViewCompanyFinancials: true });
    expect(b2bDashboardCapabilities("COMPANY_ADMIN")).toEqual({ canApprove: true, canViewCompanyFinancials: true });
  });
});
