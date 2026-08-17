import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { PackageSearch } from "lucide-react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { MainLayout } from "@/components/layout/main-layout";
import { ProductCard } from "@/components/products/product-card";
import { CatalogFilters, type CatalogCategory } from "@/components/catalog/catalog-filters";
import { CatalogToolbar } from "@/components/catalog/catalog-toolbar";
import { ActiveFilterChips } from "@/components/catalog/active-filter-chips";
import { CatalogPagination } from "@/components/catalog/catalog-pagination";
import { fetchBackendJson } from "@/lib/backend";
import { catalogHref, normalizeCatalogState, toCatalogApiQuery, type CatalogState } from "@/lib/catalog-state";
import { catalogAvailableQty } from "@/lib/catalog-inventory";

export const metadata: Metadata = { title: "Products — Avenick Commerce" };
export const dynamic = "force-dynamic";

interface RawSearchParams {
  category?: string | string[];
  search?: string | string[];
  page?: string | string[];
  sort?: string | string[];
  inStock?: string | string[];
  minPrice?: string | string[];
  maxPrice?: string | string[];
}

interface CatalogProduct {
  id: string;
  slug: string;
  nameEn: string;
  nameAr: string;
  sku: string;
  sellerId: string;
  moq: number;
  images?: { url: string }[];
  prices?: { price: number | string }[];
  inventory?: { qty: number; reservedQty: number }[];
  variants?: { inventory: { qty: number; reservedQty: number }[] }[];
  seller?: { businessNameEn?: string; businessNameAr?: string };
}

interface CatalogResponse {
  products: CatalogProduct[];
  total: number;
  totalPages: number;
  page: number;
}

async function CatalogExperience({ state, locale }: { state: CatalogState; locale: "en" | "ar" }) {
  const t = await getTranslations("catalog");
  const [catalog, categories] = await Promise.all([
    fetchBackendJson<CatalogResponse>(`/api/products?${toCatalogApiQuery(state)}`),
    fetchBackendJson<CatalogCategory[]>("/api/categories"),
  ]);
  const currentPage = Number(state.page ?? "1");
  if (currentPage > 1 && (catalog.totalPages === 0 || currentPage > catalog.totalPages)) {
    redirect(catalogHref(state, { page: catalog.totalPages > 1 ? String(catalog.totalPages) : undefined }));
  }
  const hasFacets = Boolean(state.category || state.minPrice || state.maxPrice || state.inStock);
  const recoveryHref = state.search && !hasFacets
    ? "/products"
    : catalogHref(state, { category: undefined, inStock: undefined, minPrice: undefined, maxPrice: undefined, page: undefined });

  return (
    <>
      <CatalogToolbar total={catalog.total} state={state} categories={categories} locale={locale} />
      <ActiveFilterChips state={state} categories={categories} locale={locale} />
      <div className="flex items-start gap-6">
        <aside aria-label={t("filters")} className="sticky top-44 hidden w-64 shrink-0 lg:block">
          <CatalogFilters categories={categories} state={state} locale={locale} />
        </aside>
        <section aria-labelledby="catalog-result-count" className="min-w-0 flex-1">
          {catalog.products.length === 0 ? (
            <div className="commerce-surface flex flex-col items-center justify-center rounded-3xl px-5 py-20 text-center">
              <span className="mb-4 grid h-16 w-16 place-items-center rounded-2xl bg-secondary text-muted-foreground">
                <PackageSearch aria-hidden="true" className="h-8 w-8" />
              </span>
              <h2 className="text-lg font-semibold">{t("noProducts")}</h2>
              <p className="mt-2 max-w-md text-sm text-muted-foreground">{t("adjustFilters")}</p>
              <Link href={recoveryHref} className="mt-6 inline-flex min-h-11 items-center rounded-xl bg-primary px-5 text-sm font-semibold text-primary-foreground hover:bg-primary/90">
                {state.search && !hasFacets ? t("browseAll") : t("clearAll")}
              </Link>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3 md:grid-cols-3 md:gap-4 xl:grid-cols-4">
                {catalog.products.map((product) => {
                  const price = product.prices?.[0];
                  const available = catalogAvailableQty(product);
                  return (
                    <ProductCard
                      key={product.id}
                      id={product.id}
                      slug={product.slug}
                      nameEn={product.nameEn}
                      nameAr={product.nameAr}
                      imageUrl={product.images?.[0]?.url}
                      price={price ? Number(price.price) : 0}
                      sku={product.sku}
                      sellerId={product.sellerId}
                      sellerName={locale === "ar" ? product.seller?.businessNameAr : product.seller?.businessNameEn}
                      inStock={available > 0}
                      moq={product.moq}
                    />
                  );
                })}
              </div>
              <CatalogPagination state={state} current={currentPage} total={catalog.totalPages} />
            </>
          )}
        </section>
      </div>
    </>
  );
}

function CatalogSkeleton({ label }: { label: string }) {
  return (
    <>
      <div aria-hidden="true" className="space-y-4">
        <div className="h-16 rounded-2xl bg-muted animate-pulse" />
        <div className="flex gap-6">
          <div className="hidden h-96 w-64 shrink-0 rounded-2xl bg-muted animate-pulse lg:block" />
          <div className="grid min-w-0 flex-1 grid-cols-2 gap-3 md:grid-cols-3 md:gap-4 xl:grid-cols-4">
            {Array.from({ length: 8 }, (_, index) => <div key={index} className="aspect-[3/4] rounded-2xl bg-muted animate-pulse" />)}
          </div>
        </div>
      </div>
      <p role="status" className="sr-only">{label}</p>
    </>
  );
}

export default async function ProductsPage({ searchParams }: { searchParams: RawSearchParams }) {
  const state = normalizeCatalogState(searchParams);
  const cookieStore = await cookies();
  const locale = (cookieStore.get("AVENICK_LOCALE")?.value === "ar" ? "ar" : "en") as "en" | "ar";
  const t = await getTranslations("catalog");
  const title = state.search ? t("resultsFor", { query: state.search }) : state.category ? t("categoryProducts") : t("allProducts");

  return (
    <MainLayout>
      <div className="min-h-screen bg-background">
        <div className="mx-auto max-w-7xl px-3 py-7 sm:px-4 sm:py-9">
          <p className="mb-2 text-xs font-semibold uppercase tracking-[0.16em] text-primary">{t("marketplace")}</p>
          <h1 className="mb-6 text-3xl font-bold tracking-tight sm:text-4xl">{title}</h1>
          <Suspense fallback={<CatalogSkeleton label={t("loadingProducts")} />}>
            <CatalogExperience state={state} locale={locale} />
          </Suspense>
        </div>
      </div>
    </MainLayout>
  );
}
