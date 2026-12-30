/**
 * How the grantable permissions are laid out on the team page. The list itself
 * belongs to the database service; a test fails if one is missing here.
 */
export const PERMISSION_GROUPS = [
  { key: "overview", permissions: ["dashboard.view", "analytics.view"] },
  { key: "catalog", permissions: ["catalog.view", "catalog.manage", "pricing.manage", "inventory.view", "inventory.manage"] },
  { key: "orders", permissions: ["orders.view", "orders.fulfill", "shipments.view", "shipments.manage", "returns.view", "returns.manage"] },
  { key: "quotes", permissions: ["rfqs.view", "quotes.submit"] },
  { key: "finance", permissions: ["finance.view"] },
  { key: "documents", permissions: ["documents.view", "documents.manage"] },
  { key: "account", permissions: ["settings.manage", "support.view", "support.manage"] },
] as const;

/** Permission strings carry a dot, which a message path would read as nesting. */
export const permissionKey = (permission: string) => `permissions.${permission.replace(".", "_")}`;
