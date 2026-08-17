import { getTranslations } from "next-intl/server";
import { activeCatalogFilterCount, type CatalogState } from "@/lib/catalog-state";
import { SortSelect } from "@/components/products/sort-select";
import type { CatalogCategory } from "./catalog-filters";
import { CatalogFilterDrawer } from "./catalog-filter-drawer";

export async function CatalogToolbar({ total, state, categories, locale }: { total: number; state: CatalogState; categories: CatalogCategory[]; locale: "en" | "ar" }) {
  const t = await getTranslations("catalog");
  const activeCount = activeCatalogFilterCount(state);

  return (
    <div className="commerce-glass sticky top-16 z-30 mb-4 flex min-h-16 flex-wrap items-center justify-between gap-3 rounded-2xl border px-3 py-2 shadow-card sm:top-24 sm:px-4">
      <p id="catalog-result-count" className="text-sm text-muted-foreground">
        <span className="font-semibold text-foreground">{t("productsFound", { count: total })}</span>
        {state.search && <span className="hidden sm:inline"> · {t("resultsFor", { query: state.search })}</span>}
      </p>
      <div className="flex items-center gap-2">
        <CatalogFilterDrawer
          state={state}
          categories={categories}
          locale={locale}
          activeCount={activeCount}
          labels={{
            filters: t("filters"), filtersWithCount: t("filtersWithCount", { count: activeCount }),
            categories: t("categories"), allCategories: t("allCategories"), priceRange: t("priceRange"), availability: t("availability"),
            inStockOnly: t("inStockOnly"), apply: t("applyFilters"), cancel: t("cancel"), clear: t("clearFilters"), close: t("closeFilters"),
            ranges: { under50: t("under50"), from50To200: t("from50To200"), from200To500: t("from200To500"), above500: t("above500") },
          }}
        />
        <SortSelect />
      </div>
    </div>
  );
}
