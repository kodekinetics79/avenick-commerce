import { describe, expect, it } from "vitest";
import { activeB2BNavKey, visibleB2BNavItems } from "./b2b-navigation";

describe("activeB2BNavKey", () => {
  it.each([
    ["/b2b", "overview"],
    ["/b2b/rfq/new", "newRfq"],
    ["/b2b/rfq/rfq_123", "quotes"],
    ["/b2b/quotes", "quotes"],
    ["/b2b/approval-policies", "approvalPolicies"],
    ["/b2b/approvals", "approvals"],
    ["/b2b/purchase-orders/po_123", "purchaseOrders"],
  ])("maps %s to one navigation item", (pathname, expected) => {
    expect(activeB2BNavKey(pathname)).toBe(expected);
  });

  it("does not treat registration as a workspace destination", () => {
    expect(activeB2BNavKey("/b2b/register")).toBeUndefined();
  });
});

describe("visibleB2BNavItems", () => {
  const keys = (role: string | null) => visibleB2BNavItems(role).map((item) => item.key);

  it("does not advertise financial or administrative workspaces to buyers", () => {
    expect(keys("COMPANY_BUYER")).not.toEqual(expect.arrayContaining(["billing", "analytics", "approvals", "approvalPolicies", "team"]));
  });

  it("shows financial and approval workspaces to approvers, but not admin management", () => {
    expect(keys("COMPANY_APPROVER")).toEqual(expect.arrayContaining(["billing", "analytics", "approvals"]));
    expect(keys("COMPANY_APPROVER")).not.toEqual(expect.arrayContaining(["approvalPolicies", "team"]));
  });

  it("shows the complete workspace to company administrators", () => {
    expect(keys("COMPANY_ADMIN")).toHaveLength(12);
  });
});
