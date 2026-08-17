import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Search, Sparkles, ArrowRight } from "lucide-react";
import { cookies } from "next/headers";
import { getTranslations } from "next-intl/server";
import { MainLayout } from "@/components/layout/main-layout";
import { fetchBackendJson } from "@/lib/backend";
import { catalogHref, legacySearchHref, type CatalogRawValue } from "@/lib/catalog-state";
import type { CatalogCategory } from "@/components/catalog/catalog-filters";

export const metadata: Metadata = { title: "Search — Avenick Commerce" };
export const dynamic = "force-dynamic";

const SUGGESTIONS = {
  en: ["Safety helmets", "Office chairs", "Industrial gloves", "First aid kit"],
  ar: ["خوذات السلامة", "كراسي مكتبية", "قفازات صناعية", "حقيبة إسعافات أولية"],
};

export default async function SearchPage({ searchParams }: { searchParams: { q?: CatalogRawValue } }) {
  const redirectHref = legacySearchHref(searchParams.q);
  if (redirectHref) redirect(redirectHref);

  const cookieStore = await cookies();
  const locale = (cookieStore.get("AVENICK_LOCALE")?.value === "ar" ? "ar" : "en") as "en" | "ar";
  const t = await getTranslations("catalog");
  const categories = await fetchBackendJson<CatalogCategory[]>("/api/categories");

  return (
    <MainLayout>
      <div className="relative min-h-screen overflow-hidden bg-background">
        <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-96 bg-grid mask-fade-b opacity-50" />
        <div aria-hidden="true" className="pointer-events-none absolute -top-28 start-1/4 h-80 w-80 rounded-full bg-primary/15 blur-[100px]" />
        <div className="relative mx-auto max-w-6xl px-4 py-12 sm:py-16">
          <section className="commerce-glass mx-auto max-w-3xl rounded-3xl border p-6 text-center shadow-elevated sm:p-10">
            <span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-primary/10 text-primary"><Search aria-hidden="true" className="h-6 w-6" /></span>
            <h1 className="mt-5 text-3xl font-bold tracking-tight sm:text-4xl">{t("searchProducts")}</h1>
            <p className="mx-auto mt-2 max-w-xl text-sm text-muted-foreground sm:text-base">{t("searchIntro")}</p>
            <form role="search" action="/products" method="get" className="mx-auto mt-7 flex max-w-2xl flex-col gap-2 sm:flex-row">
              <label htmlFor="discovery-search" className="sr-only">{t("searchProducts")}</label>
              <input id="discovery-search" name="search" type="search" maxLength={200} placeholder={t("searchPlaceholder")} className="min-h-12 min-w-0 flex-1 rounded-xl border border-input bg-background px-4 text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring" />
              <button type="submit" className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-primary px-6 text-sm font-semibold text-primary-foreground shadow-glow-sm hover:bg-primary/90">
                {t("searchButton")}<ArrowRight aria-hidden="true" className="h-4 w-4 rtl:rotate-180" />
              </button>
            </form>
          </section>

          <section className="mt-10" aria-labelledby="suggested-searches">
            <div className="mb-4 flex items-center gap-2">
              <Sparkles aria-hidden="true" className="h-4 w-4 text-primary" />
              <h2 id="suggested-searches" className="font-semibold">{t("suggestedSearches")}</h2>
            </div>
            <div className="flex flex-wrap gap-2">
              {SUGGESTIONS[locale].map((suggestion) => (
                <Link key={suggestion} href={catalogHref({}, { search: suggestion })} className="inline-flex min-h-11 items-center rounded-full border border-border bg-card px-4 text-sm font-medium transition-colors hover:border-primary/40 hover:text-primary">
                  {suggestion}
                </Link>
              ))}
            </div>
          </section>

          <section className="mt-10" aria-labelledby="browse-categories">
            <h2 id="browse-categories" className="mb-4 font-semibold">{t("browseCategories")}</h2>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
              {categories.slice(0, 8).map((category) => (
                <Link key={category.id} href={catalogHref({}, { category: category.slug })} className="commerce-surface group flex min-h-24 items-center justify-between gap-3 rounded-2xl p-4 transition-[border-color,box-shadow,transform] hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-card motion-reduce:transform-none">
                  <span className="text-start text-sm font-semibold">{locale === "ar" ? category.nameAr : category.nameEn}</span>
                  <ArrowRight aria-hidden="true" className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 rtl:rotate-180 rtl:group-hover:-translate-x-0.5 motion-reduce:transform-none" />
                </Link>
              ))}
            </div>
          </section>
        </div>
      </div>
    </MainLayout>
  );
}
