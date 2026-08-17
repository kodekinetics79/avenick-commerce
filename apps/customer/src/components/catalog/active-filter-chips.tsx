import Link from "next/link";
import { X } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { catalogHref, type CatalogState } from "@/lib/catalog-state";
import type { CatalogCategory } from "./catalog-filters";

export async function ActiveFilterChips({ state, categories, locale }: { state: CatalogState; categories: CatalogCategory[]; locale: "en" | "ar" }) {
  const t = await getTranslations("catalog");
  const category = categories.find((item) => item.slug === state.category);
  const priceKey = state.minPrice === "0" && state.maxPrice === "50" ? "under50"
    : state.minPrice === "50" && state.maxPrice === "200" ? "from50To200"
    : state.minPrice === "200" && state.maxPrice === "500" ? "from200To500"
    : state.minPrice === "500" && !state.maxPrice ? "above500"
    : undefined;
  const chips = [
    category ? { label: locale === "ar" ? category.nameAr : category.nameEn, href: catalogHref(state, { category: undefined }) } : null,
    priceKey ? { label: t(priceKey), href: catalogHref(state, { minPrice: undefined, maxPrice: undefined }) } : null,
    state.inStock === "1" ? { label: t("inStockOnly"), href: catalogHref(state, { inStock: undefined }) } : null,
  ].filter((chip): chip is { label: string; href: string } => Boolean(chip));

  if (chips.length === 0) return null;
  return (
    <nav aria-label={t("activeFilters")} className="mb-4">
      <ul className="flex gap-2 overflow-x-auto pb-1 scrollbar-hide">
        {chips.map((chip) => (
          <li key={chip.label}>
            <Link href={chip.href} aria-label={t("removeFilter", { filter: chip.label })} className="inline-flex min-h-11 items-center gap-2 whitespace-nowrap rounded-full border border-primary/20 bg-primary/10 px-3 text-sm font-medium text-primary hover:bg-primary/15">
              {chip.label}<X aria-hidden="true" className="h-3.5 w-3.5" />
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
