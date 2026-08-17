"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { ArrowUpDown } from "lucide-react";
import { useTranslations } from "next-intl";
import { CATALOG_SORTS, catalogHref, normalizeCatalogState, type CatalogSort } from "@/lib/catalog-state";

const SORT_OPTIONS = [
  { value: "newest", labelKey: "newest" },
  { value: "name_asc", labelKey: "nameAsc" },
] as const;

export function SortSelect() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const t = useTranslations("catalog");
  const requested = searchParams.get("sort");
  const current = CATALOG_SORTS.includes(requested as CatalogSort) ? requested as CatalogSort : "newest";

  function handleChange(e: React.ChangeEvent<HTMLSelectElement>) {
    const state = normalizeCatalogState(Object.fromEntries(searchParams.entries()));
    const sort = e.target.value as CatalogSort;
    router.push(catalogHref(state, { sort: sort === "newest" ? undefined : sort }));
  }

  return (
    <div className="flex items-center gap-2">
      <ArrowUpDown aria-hidden="true" className="hidden h-3.5 w-3.5 text-muted-foreground sm:block" />
      <label htmlFor="catalog-sort" className="sr-only">{t("sortBy")}</label>
      <select
        id="catalog-sort"
        value={current}
        onChange={handleChange}
        className="min-h-11 rounded-xl border border-border bg-background px-3 text-sm font-medium text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
      >
        {SORT_OPTIONS.map((o) => (
          <option key={o.value} value={o.value}>{t(o.labelKey)}</option>
        ))}
      </select>
    </div>
  );
}
