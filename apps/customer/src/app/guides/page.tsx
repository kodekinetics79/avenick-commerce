import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import { ArrowRight, ClipboardList, Rss } from "lucide-react";
import { PageHeader } from "@avenick/ui";
import { MainLayout } from "@/components/layout/main-layout";
import { sourcingGuides } from "@/content/sourcing-guides";
import { canonicalFor } from "@/lib/page-metadata";

export const dynamic = "force-dynamic";

async function locale() { return (await cookies()).get("AVENICK_LOCALE")?.value === "ar" ? "ar" : "en"; }

export async function generateMetadata(): Promise<Metadata> {
  const ar = await locale() === "ar";
  const canonical = canonicalFor("/guides");
  return {
    title: ar ? "أدلة التوريد الصناعي" : "Industrial sourcing guides",
    description: ar ? "قوائم عملية لطلبات عروض الأسعار والتحقق من أرقام القطع ومقارنة عروض الموردين." : "Practical checklists for industrial RFQs, manufacturer part numbers, datasheets and supplier quote comparisons.",
    alternates: { ...canonical.alternates, types: { "application/rss+xml": "/guides/feed.xml" } },
  };
}

export default async function GuidesPage() {
  const lang = await locale();
  const ar = lang === "ar";
  return <MainLayout><div className="mx-auto max-w-shell px-gutter py-block">
    <PageHeader eyebrow={ar ? "معرفة تساعدك على الشراء" : "BUY WITH A CLEAR BRIEF"} title={ar ? "أدلة التوريد الصناعي" : "Industrial sourcing guides"} description={ar ? "جهّز طلبك، وتحقق من القطعة، وقارن العروض على أساس واضح." : "Prepare your requirement, verify the part, and compare quotes on a clear basis."} />
    <div className="grid gap-6 md:grid-cols-3">
      {sourcingGuides.map(guide => <Link key={guide.slug} href={`/guides/${guide.slug}`} className="u-focus flex flex-col rounded-surface border border-border bg-surface-1 p-6 transition-colors hover:bg-surface-2">
        <ClipboardList aria-hidden="true" className="mb-6 text-primary-ink" />
        <h2 className="u-h3">{guide.copy[lang].title}</h2><p className="u-body mt-4 flex-1 text-ink-2">{guide.copy[lang].description}</p>
        <span className="mt-6 flex items-center gap-2 font-medium text-primary-ink">{ar ? "اقرأ الدليل" : "Read the guide"}<ArrowRight size={16} aria-hidden="true" className="rtl:rotate-180" /></span>
      </Link>)}
    </div>
    <div className="mt-10 flex flex-wrap gap-6 text-primary-ink">
      <Link className="u-focus rounded-nested underline" href="/categories">{ar ? "استكشف الفئات" : "Explore product categories"}</Link>
      <Link className="u-focus rounded-nested underline" href="/b2b/rfq/new">{ar ? "ابدأ طلب عرض سعر" : "Start a request for quotation"}</Link>
      <a className="u-focus flex items-center gap-2 rounded-nested underline" href="/guides/feed.xml"><Rss size={16} aria-hidden="true" />{ar ? "خلاصة الأدلة بالإنجليزية (RSS)" : "English guide feed (RSS)"}</a>
    </div>
  </div></MainLayout>;
}
