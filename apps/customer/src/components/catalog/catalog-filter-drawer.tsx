"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { SlidersHorizontal } from "lucide-react";
import {
  Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter,
  DialogHeader, DialogTitle, DialogTrigger,
} from "@avenick/ui";
import { catalogHref, type CatalogState } from "@/lib/catalog-state";
import type { CatalogCategory } from "./catalog-filters";

const RANGES = [
  { value: "0:50", min: "0", max: "50", label: "under50" },
  { value: "50:200", min: "50", max: "200", label: "from50To200" },
  { value: "200:500", min: "200", max: "500", label: "from200To500" },
  { value: "500:", min: "500", max: undefined, label: "above500" },
] as const;

interface DrawerLabels {
  filters: string;
  filtersWithCount: string;
  categories: string;
  allCategories: string;
  priceRange: string;
  availability: string;
  inStockOnly: string;
  apply: string;
  cancel: string;
  clear: string;
  close: string;
  ranges: Record<(typeof RANGES)[number]["label"], string>;
}

export function CatalogFilterDrawer({ state, categories, locale, activeCount, labels }: { state: CatalogState; categories: CatalogCategory[]; locale: "en" | "ar"; activeCount: number; labels: DrawerLabels }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [draft, setDraft] = React.useState<Pick<CatalogState, "category" | "minPrice" | "maxPrice" | "inStock">>({});

  function syncFromCurrent(nextOpen: boolean) {
    if (nextOpen) setDraft({ category: state.category, minPrice: state.minPrice, maxPrice: state.maxPrice, inStock: state.inStock });
    setOpen(nextOpen);
  }

  const selectedRange = `${draft.minPrice ?? ""}:${draft.maxPrice ?? ""}`;
  const rowClass = "flex min-h-11 cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-sm hover:bg-secondary";

  return (
    <Dialog open={open} onOpenChange={syncFromCurrent}>
      <DialogTrigger asChild>
        <button type="button" className="flex min-h-11 items-center gap-2 rounded-xl border border-border bg-background/90 px-3 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:hidden">
          <SlidersHorizontal aria-hidden="true" className="h-4 w-4" />
          {activeCount > 0 ? labels.filtersWithCount : labels.filters}
        </button>
      </DialogTrigger>
      <DialogContent closeLabel={labels.close} className="!bottom-0 !left-0 !right-0 !top-auto !max-h-[85dvh] !max-w-none !translate-x-0 !translate-y-0 !rounded-b-none !rounded-t-3xl p-0">
        <DialogHeader className="border-b border-border px-5 py-4 pe-14 text-start">
          <DialogTitle>{labels.filters}</DialogTitle>
          <DialogDescription className="sr-only">{labels.filters}</DialogDescription>
        </DialogHeader>
        <div className="overflow-y-auto px-4 py-2">
          <fieldset className="border-b border-border py-3">
            <legend className="px-2 pb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{labels.categories}</legend>
            {[{ id: "", slug: "", nameEn: labels.allCategories, nameAr: labels.allCategories }, ...categories].map((category) => (
              <label key={category.id || "all"} className={rowClass}>
                <input type="radio" name="mobile-category" value={category.slug} checked={(draft.category ?? "") === category.slug} onChange={() => setDraft((value) => ({ ...value, category: category.slug || undefined }))} className="h-4 w-4 accent-primary" />
                <span>{category.id ? (locale === "ar" ? category.nameAr : category.nameEn) : labels.allCategories}</span>
              </label>
            ))}
          </fieldset>
          <fieldset className="border-b border-border py-3">
            <legend className="px-2 pb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{labels.priceRange}</legend>
            {RANGES.map((range) => (
              <label key={range.value} className={rowClass}>
                <input type="radio" name="mobile-price" value={range.value} checked={selectedRange === range.value} onChange={() => setDraft((value) => ({ ...value, minPrice: range.min, maxPrice: range.max }))} className="h-4 w-4 accent-primary" />
                <span>{labels.ranges[range.label]}</span>
              </label>
            ))}
          </fieldset>
          <fieldset className="py-3">
            <legend className="px-2 pb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{labels.availability}</legend>
            <label className={rowClass}>
              <input type="checkbox" checked={draft.inStock === "1"} onChange={(event) => setDraft((value) => ({ ...value, inStock: event.target.checked ? "1" : undefined }))} className="h-4 w-4 accent-primary" />
              <span>{labels.inStockOnly}</span>
            </label>
          </fieldset>
        </div>
        <DialogFooter className="border-t border-border bg-background px-4 pb-[calc(1rem+env(safe-area-inset-bottom))] pt-3 sm:flex-row">
          <button
            type="button"
            onClick={() => setDraft({ category: undefined, minPrice: undefined, maxPrice: undefined, inStock: undefined })}
            className="min-h-11 rounded-xl px-4 text-sm font-semibold text-primary hover:bg-primary/5"
          >
            {labels.clear}
          </button>
          <DialogClose className="min-h-11 rounded-xl border border-border px-4 text-sm font-semibold hover:bg-secondary">{labels.cancel}</DialogClose>
          <button type="button" onClick={() => { router.push(catalogHref(state, draft)); setOpen(false); }} className="min-h-11 rounded-xl bg-primary px-5 text-sm font-semibold text-primary-foreground hover:bg-primary/90">{labels.apply}</button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
