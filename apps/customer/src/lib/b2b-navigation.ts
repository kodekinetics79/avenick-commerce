export const B2B_NAV_ITEMS = [
  { key: "overview", href: "/b2b" },
  { key: "purchaseOrders", href: "/b2b/purchase-orders" },
  { key: "newRfq", href: "/b2b/rfq/new" },
  { key: "quotes", href: "/b2b/quotes" },
  { key: "approvals", href: "/b2b/approvals" },
  { key: "approvalPolicies", href: "/b2b/approval-policies" },
  { key: "lists", href: "/b2b/lists" },
  { key: "billing", href: "/b2b/billing" },
  { key: "analytics", href: "/b2b/analytics" },
  { key: "team", href: "/b2b/team" },
  { key: "addresses", href: "/b2b/addresses" },
  { key: "company", href: "/b2b/company" },
] as const;

export type B2BNavKey = (typeof B2B_NAV_ITEMS)[number]["key"];

const FINANCIAL_KEYS: B2BNavKey[] = ["billing", "analytics"];
const APPROVER_KEYS: B2BNavKey[] = ["approvals"];
const ADMIN_KEYS: B2BNavKey[] = ["approvalPolicies", "team"];

export function visibleB2BNavItems(role: string | null) {
  const approver = role === "COMPANY_ADMIN" || role === "COMPANY_APPROVER";
  const admin = role === "COMPANY_ADMIN";
  return B2B_NAV_ITEMS.filter(({ key }) => {
    if (FINANCIAL_KEYS.includes(key) || APPROVER_KEYS.includes(key)) return approver;
    if (ADMIN_KEYS.includes(key)) return admin;
    return true;
  });
}

export function activeB2BNavKey(pathname: string): B2BNavKey | undefined {
  if (pathname === "/b2b") return "overview";
  if (pathname === "/b2b/rfq/new") return "newRfq";
  if (pathname === "/b2b/quotes" || pathname.startsWith("/b2b/rfq/")) return "quotes";

  return B2B_NAV_ITEMS.find(
    (item) => item.href !== "/b2b" && item.href !== "/b2b/rfq/new" && item.href !== "/b2b/quotes"
      && (pathname === item.href || pathname.startsWith(`${item.href}/`)),
  )?.key;
}
