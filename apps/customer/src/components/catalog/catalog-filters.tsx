import Link from "next/link";
import { Check, SlidersHorizontal } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { catalogHref, type CatalogState } from "@/lib/catalog-state";

export interface CatalogCategory {
  id: string;
  slug: string;
  nameEn: string;
  nameAr: string;
}

const PRICE_RANGES = [
  { key: "under50", min: "0", max: "50" },
  { key: "from50To200", min: "50", max: "200" },
  { key: "from200To500", min: "200", max: "500" },
  { key: "above500", min: "500", max: undefined },
] as const;

export async function CatalogFilters({ categories, state, locale }: { categories: CatalogCategory[]; state: CatalogState; locale: "en" | "ar" }) {
  const t = await getTranslations("catalog");
  const optionClass = (active: boolean) => `flex min-h-11 items-center gap-3 rounded-xl px-3 py-2 text-sm transition-colors ${active ? "bg-primary/10 font-semibold text-primary" : "text-muted-foreground hover:bg-secondary hover:text-foreground"}`;

  return (
    <div className="commerce-surface rounded-2xl p-3">
      <div className="flex items-center gap-2 px-2 pb-3">
        <SlidersHorizontal aria-hidden="true" className="h-4 w-4 text-primary" />
        <h2 className="text-sm font-semibold">{t("filters")}</h2>
      </div>

      <section aria-labelledby="catalog-categories" className="border-t border-border py-3">
        <h3 id="catalog-categories" className="px-2 pb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t("categories")}</h3>
        <ul className="space-y-0.5">
          <li>
            <Link href={catalogHref(state, { category: undefined })} className={optionClass(!state.category)}>
              <span className="min-w-0 flex-1">{t("allCategories")}</span>
              {!state.category && <Check aria-hidden="true" className="h-4 w-4" />}
              {!state.category && <span className="sr-only">{t("selected")}</span>}
            </Link>
          </li>
          {categories.map((category) => {
            const active = state.category === category.slug;
            return (
              <li key={category.id}>
                <Link href={catalogHref(state, { category: category.slug })} className={optionClass(active)}>
                  <span className="min-w-0 flex-1 truncate">{locale === "ar" ? category.nameAr : category.nameEn}</span>
                  {active && <Check aria-hidden="true" className="h-4 w-4" />}
                  {active && <span className="sr-only">{t("selected")}</span>}
                </Link>
              </li>
            );
          })}
        </ul>
      </section>

      <section aria-labelledby="catalog-price" className="border-t border-border py-3">
        <h3 id="catalog-price" className="px-2 pb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t("priceRange")}</h3>
        <ul className="space-y-0.5">
          {PRICE_RANGES.map((range) => {
            const active = state.minPrice === range.min && state.maxPrice === range.max;
            return (
              <li key={range.key}>
                <Link
                  href={catalogHref(state, active ? { minPrice: undefined, maxPrice: undefined } : { minPrice: range.min, maxPrice: range.max })}
                  className={optionClass(active)}
                >
                  <span className="min-w-0 flex-1">{t(range.key)}</span>
                  {active && <Check aria-hidden="true" className="h-4 w-4" />}
                  {active && <span className="sr-only">{t("selected")}</span>}
                </Link>
              </li>
            );
          })}
        </ul>
      </section>

      <section aria-labelledby="catalog-availability" className="border-t border-border pt-3">
        <h3 id="catalog-availability" className="px-2 pb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t("availability")}</h3>
        <Link
          href={catalogHref(state, { inStock: state.inStock === "1" ? undefined : "1" })}
          className={optionClass(state.inStock === "1")}
        >
          <span className="min-w-0 flex-1">{t("inStockOnly")}</span>
          {state.inStock === "1" && <Check aria-hidden="true" className="h-4 w-4" />}
          {state.inStock === "1" && <span className="sr-only">{t("selected")}</span>}
        </Link>
      </section>

      {(state.category || state.minPrice || state.maxPrice || state.inStock) && (
        <Link href={catalogHref(state, { category: undefined, minPrice: undefined, maxPrice: undefined, inStock: undefined })} className="mt-3 flex min-h-11 items-center justify-center rounded-xl border border-border px-3 text-sm font-semibold text-primary hover:bg-primary/5">
          {t("clearFilters")}
        </Link>
      )}
    </div>
  );
}
