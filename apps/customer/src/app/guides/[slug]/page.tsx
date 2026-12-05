import type { Metadata } from "next";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import Link from "next/link";
import { Button, Eyebrow } from "@avenick/ui";
import { platformName, selfOrigin } from "@avenick/utils/portal-config";
import { MainLayout } from "@/components/layout/main-layout";
import { findSourcingGuide, sourcingGuides } from "@/content/sourcing-guides";
import { canonicalFor } from "@/lib/page-metadata";
import { JsonLd } from "@/components/seo/json-ld";
import { guideArticle } from "@/components/seo/guide-discovery";
import { breadcrumbList } from "@/components/seo/structured-data";

export const dynamic = "force-dynamic";
type Props = { params: Promise<{ slug: string }> };
async function locale() { return (await cookies()).get("AVENICK_LOCALE")?.value === "ar" ? "ar" : "en"; }

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const guide = findSourcingGuide((await params).slug);
  if (!guide) return { robots: { index: false, follow: false } };
  const copy = guide.copy[await locale()];
  return { title: copy.title, description: copy.description, ...canonicalFor(`/guides/${guide.slug}`) };
}

export default async function GuidePage({ params }: Props) {
  const guide = findSourcingGuide((await params).slug);
  if (!guide) notFound();
  const lang = await locale();
  const ar = lang === "ar";
  const copy = guide.copy[lang];
  const origin = selfOrigin("customer");
  const guidesLabel = ar ? "أدلة التوريد" : "Sourcing guides";
  return <MainLayout>
    {origin && <JsonLd data={{ "@graph": [guideArticle(guide, lang, origin, platformName()), breadcrumbList(origin, [{ name: guidesLabel, path: "/guides" }, { name: copy.title, path: `/guides/${guide.slug}` }])] }} />}
    <article className="mx-auto max-w-4xl px-gutter py-block [overflow-wrap:anywhere]">
      <nav aria-label={ar ? "مسار التنقل" : "Breadcrumb"} className="mb-8 flex flex-wrap gap-2 text-sm text-ink-2"><Link className="u-focus rounded-nested underline" href="/guides">{guidesLabel}</Link><span aria-hidden="true">/</span><span aria-current="page">{copy.title}</span></nav>
      <Eyebrow>{guidesLabel}</Eyebrow><h1 className="u-h1 mt-4">{copy.title}</h1>
      <p className="u-body mt-6 text-ink-2">{copy.intro}</p>
      <nav aria-label={ar ? "محتويات الدليل" : "On this page"} className="my-8 rounded-surface border border-border bg-surface-1 p-6"><p className="font-semibold">{ar ? "في هذا الدليل" : "In this guide"}</p><ul className="mt-3 space-y-3">{copy.sections.map(section => <li key={section.id}><a className="u-focus rounded-nested text-primary-ink underline" href={`#${section.id}`}>{section.title}</a></li>)}<li><a className="u-focus rounded-nested text-primary-ink underline" href="#checklist">{copy.checklistTitle}</a></li></ul></nav>
      {copy.sections.map(section => <section key={section.id} id={section.id} className="my-10 scroll-mt-28"><h2 className="u-h2">{section.title}</h2>{section.paragraphs.map((paragraph, index) => <p key={index} className="u-body mt-4 text-ink-2">{paragraph}</p>)}{section.checklist && <ul className="mt-4 list-disc space-y-3 ps-6 text-ink-2">{section.checklist.map(item => <li key={item}>{item}</li>)}</ul>}</section>)}
      <section id="checklist" className="my-10 scroll-mt-28 rounded-surface border border-border bg-surface-1 p-6"><h2 className="u-h2">{copy.checklistTitle}</h2><ul className="mt-5 list-disc space-y-3 ps-6">{copy.checklist.map(item => <li key={item}>{item}</li>)}</ul></section>
      <section className="my-10"><h2 className="u-h3">{ar ? "مراجع للاطلاع" : "References and further reading"}</h2><ul className="mt-4 list-disc space-y-3 ps-6">{guide.sources.map(source => <li key={source.url}><a className="u-focus rounded-nested text-primary-ink underline" href={source.url}>{source.title}</a></li>)}</ul></section>
      <aside className="my-10 border-t border-border pt-8"><h2 className="u-h2">{ar ? "جهّز متطلباتك للخطوة التالية" : "Put your requirement to work"}</h2><div className="mt-5 flex flex-wrap gap-4"><Button asChild><Link href="/b2b/rfq/new">{ar ? "اطلب عرض سعر" : "Request a quote"}</Link></Button><Button asChild variant="secondary"><Link href="/categories">{ar ? "استكشف الفئات" : "Explore categories"}</Link></Button></div></aside>
      <nav aria-label={ar ? "أدلة ذات صلة" : "Related guides"} className="border-t border-border pt-8"><h2 className="u-h3">{ar ? "تابع القراءة" : "Keep reading"}</h2><ul className="mt-4 space-y-3">{sourcingGuides.filter(item => item.slug !== guide.slug).map(item => <li key={item.slug}><Link className="u-focus rounded-nested text-primary-ink underline" href={`/guides/${item.slug}`}>{item.copy[lang].title}</Link></li>)}</ul></nav>
    </article>
  </MainLayout>;
}
