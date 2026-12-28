import type { Currency, ProductStatus } from "@avenick/database";

import type { CatalogFilters } from "@/components/products/catalog-filters";

/**
 * Turn the page's already-parsed filters into the exact service query the
 * public `/api/products` route uses. Server pages call `listProducts` directly;
 * this helper keeps their query semantics identical without a self-HTTP hop.
 */
export function catalogServiceQuery(
  filters: CatalogFilters,
  context: {
    page: number;
    limit: number;
    wantsB2B: boolean;
    currency?: string;
    search?: string;
  },
) {
  return {
    page: context.page,
    limit: context.limit,
    search: context.search?.slice(0, 160) || undefined,
    categorySlug: filters.category,
    status: "ACTIVE" as ProductStatus,
    publiclyDiscoverable: context.wantsB2B ? undefined : true,
    b2b: context.wantsB2B ? true : undefined,
    inStock: filters.inStock,
    brandSlug: filters.brand?.slice(0, 120),
    minRating: filters.minRating,
    moqMin: filters.moqMin,
    moqMax: filters.moqMax,
    sort: filters.sort,
    ...(context.currency ? { currency: context.currency as Currency } : {}),
  };
}
