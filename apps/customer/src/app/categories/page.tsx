import Link from "next/link";
import type { Metadata } from "next";
import { cookies } from "next/headers";
import { getTranslations } from "next-intl/server";
import { ArrowRight, Boxes, ChevronRight, FileText, Layers3, ScanLine, Tag } from "lucide-react";
import { Button, Eyebrow } from "@avenick/ui";
import { MainLayout } from "@/components/layout/main-layout";
import { CategoryExplorer } from "@/components/categories/category-explorer";
import { CategoryScene } from "@/components/categories/category-scene";
import { readCategoryTreeOnce } from "@/components/seo/category-breadcrumb";
import { canonicalFor } from "@/lib/page-metadata";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("categoryDiscovery");
  return { title: t("allCategories"), description: t("metaDescription"), ...canonicalFor("/categories") };
}

export default async function CategoriesPage() {
  const [nodes, t, cookieStore] = await Promise.all([readCategoryTreeOnce(), getTranslations("categoryDiscovery"), cookies()]);
  const locale = cookieStore.get("AVENICK_LOCALE")?.value === "ar" ? "ar" : "en";
  return (
    <MainLayout>
      <div className="category-landing mx-auto max-w-shell px-gutter">
        <section className="category-discovery-hero" aria-labelledby="category-title">
          <div className="category-hero-copy">
            <Eyebrow>{t("eyebrow")}</Eyebrow>
            <h1 id="category-title">{t("title")}</h1>
            <p>{t("intro")}</p>
            <div className="mt-7 flex flex-wrap gap-3">
              <Button asChild size="lg"><a href="#explore-categories">{t("browseTitle")}<ArrowRight size={17} aria-hidden="true" className="rtl:rotate-180" /></a></Button>
              <Button asChild variant="secondary" size="lg"><Link href="/products">{t("allProducts")}</Link></Button>
            </div>
          </div>
          <div className="category-hero-visual">
            <div className="category-visual-caption"><span className="category-caption-rule" /><span>{t("sceneLabel")}</span></div>
            <CategoryScene />
            <div className="category-visual-footer"><Layers3 aria-hidden="true" size={16} /><span>{t("journeyTitle")}</span><ChevronRight aria-hidden="true" size={16} className="ms-auto rtl:rotate-180" /></div>
          </div>
        </section>

        <section id="explore-categories" className="category-browse-section"><CategoryExplorer nodes={nodes} locale={locale} /></section>

        <section className="category-journey" aria-labelledby="category-journey-title">
          <div className="category-journey-heading"><Eyebrow>{t("journeyEyebrow")}</Eyebrow><h2 id="category-journey-title" className="u-h2 mt-3">{t("journeyTitle")}</h2><p className="u-body mt-4 text-ink-2">{t("journeyBody")}</p></div>
          <div className="category-journey-steps">
            <article><Layers3 aria-hidden="true" /><h3>{t("stepOne")}</h3><p>{t("stepOneBody")}</p></article>
            <article><ScanLine aria-hidden="true" /><h3>{t("stepTwo")}</h3><p>{t("stepTwoBody")}</p></article>
            <article><Boxes aria-hidden="true" /><h3>{t("stepThree")}</h3><p>{t("stepThreeBody")}</p></article>
          </div>
        </section>

        <div className="category-shortcuts">
          <Link href="/brands" className="category-shortcut u-focus"><Tag aria-hidden="true" /><div><h2>{t("brands")}</h2><p>{t("brandsBody")}</p></div><ArrowRight className="shrink-0 rtl:rotate-180" aria-hidden="true" /></Link>
          <Link href="/products" className="category-shortcut u-focus"><Boxes aria-hidden="true" /><div><h2>{t("allProducts")}</h2><p>{t("productsBody")}</p></div><ArrowRight className="shrink-0 rtl:rotate-180" aria-hidden="true" /></Link>
        </div>

        <section className="category-rfq" aria-labelledby="category-rfq-title">
          <div><Eyebrow>{t("rfqEyebrow")}</Eyebrow><h2 id="category-rfq-title">{t("rfqTitle")}</h2><p>{t("rfqBody")}</p></div>
          <div className="category-rfq-action"><ul><li>{t("partNumber")}</li><li>{t("quantity")}</li><li>{t("requirements")}</li></ul><Button asChild size="lg"><Link href="/b2b/rfq/new"><FileText aria-hidden="true" size={17} />{t("requestQuote")}</Link></Button></div>
        </section>
      </div>
    </MainLayout>
  );
}
