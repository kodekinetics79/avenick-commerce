import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { catalogHref, paginationItems, type CatalogState } from "@/lib/catalog-state";

export async function CatalogPagination({ state, current, total }: { state: CatalogState; current: number; total: number }) {
  if (total <= 1) return null;
  const t = await getTranslations("catalog");
  const items = paginationItems(current, total);
  const target = (page: number) => catalogHref(state, { page: page === 1 ? undefined : String(page) });
  const controlClass = "grid h-11 min-w-11 place-items-center rounded-xl border border-border bg-card px-2 text-sm font-semibold transition-colors hover:border-primary/40 hover:text-primary";

  return (
    <nav aria-label={t("pageOf", { page: current, total })} className="mt-8 flex flex-wrap items-center justify-center gap-2">
      {current > 1 ? (
        <Link href={target(current - 1)} aria-label={t("previousPage")} className={controlClass}><ChevronLeft aria-hidden="true" className="h-4 w-4 rtl:rotate-180" /></Link>
      ) : <span aria-hidden="true" className={`${controlClass} cursor-not-allowed opacity-40`}><ChevronLeft className="h-4 w-4 rtl:rotate-180" /></span>}
      {items.map((item) => typeof item === "number" ? (
        <Link key={item} href={target(item)} aria-label={t("page", { page: item })} aria-current={item === current ? "page" : undefined} className={`${controlClass} ${item === current ? "border-primary bg-primary text-primary-foreground hover:text-primary-foreground" : ""}`}>{item}</Link>
      ) : <span key={item} aria-hidden="true" className="grid h-11 min-w-7 place-items-center text-muted-foreground">…</span>)}
      {current < total ? (
        <Link href={target(current + 1)} aria-label={t("nextPage")} className={controlClass}><ChevronRight aria-hidden="true" className="h-4 w-4 rtl:rotate-180" /></Link>
      ) : <span aria-hidden="true" className={`${controlClass} cursor-not-allowed opacity-40`}><ChevronRight className="h-4 w-4 rtl:rotate-180" /></span>}
      <span className="sr-only">{t("pageOf", { page: current, total })}</span>
    </nav>
  );
}
