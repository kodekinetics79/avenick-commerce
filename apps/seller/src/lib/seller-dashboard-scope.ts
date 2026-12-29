import { sellerHasAnyPermission, sellerHasPermission, type SellerPermissionContext } from "./seller-permissions";

const FINANCE_FIELDS = [
  "monthRevenue",
  "monthRevenueByCurrency",
  "pendingPayoutAmount",
  "pendingPayoutByCurrency",
] as const;
type Restricted = (typeof FINANCE_FIELDS)[number] | "recentOrders";

/**
 * `dashboard.view` opens the dashboard; it does not grant money or orders.
 * Revenue and payouts need `finance.view`. Recent orders follow the order pages,
 * which show order values to `orders.view` and `orders.fulfill` alike.
 * Withheld fields are removed, so neither the API nor the page can leak them.
 */
export function scopeSellerDashboard<T extends Record<Restricted, unknown>>(
  dashboard: T,
  ctx: SellerPermissionContext,
) {
  const scoped: Partial<T> = { ...dashboard };
  if (!sellerHasPermission(ctx, "finance.view")) for (const field of FINANCE_FIELDS) delete scoped[field];
  if (!sellerHasAnyPermission(ctx, ["orders.view", "orders.fulfill"])) delete scoped.recentOrders;
  return scoped as Omit<T, Restricted> & Partial<Pick<T, Restricted>>;
}
