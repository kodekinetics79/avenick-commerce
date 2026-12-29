import { cookies } from "next/headers";
import Link from "next/link";
import { MainLayout } from "@/components/layout/main-layout";
import { PolicyShell, type PolicySection } from "@/components/legal/policy-shell";
import { platformContacts, platformName } from "@avenick/utils/portal-config";
import { canonicalFor } from "@/lib/page-metadata";

export async function generateMetadata() {
  const isAr = (await cookies()).get("AVENICK_LOCALE")?.value === "ar";
  return {
    ...canonicalFor("/accessibility"),
    title: isAr ? "إمكانية الوصول" : "Accessibility",
    description: isAr
      ? "ما الذي نسعى إليه، وما يدعمه المتجر، وكيف تبلغون عن عائق."
      : `What ${platformName()} aims for, what the storefront supports and how to report a barrier.`,
  };
}

export const dynamic = "force-dynamic";

const LINK = "u-focus rounded-nested font-medium text-primary-ink hover:underline";

/**
 * Accessibility statement. It names a target, never a conformance level reached:
 * no audit is recorded that would back one. Each supported item is read from the
 * code — components/layout/skip-link.tsx, the `.u-focus` ring and
 * prefers-reduced-motion rules in packages/ui/src/globals.css, the theme toggle
 * and no-flash script, and the `dir` attribute set in app/layout.tsx.
 */
export default async function AccessibilityPage() {
  const isAr = (await cookies()).get("AVENICK_LOCALE")?.value === "ar";
  const name = platformName();
  const { support } = platformContacts();
  const mail = support ? (
    <a href={`mailto:${support}`} className={LINK}>
      {support}
    </a>
  ) : null;

  const sections: PolicySection[] = [
    {
      id: "aim",
      titleEn: "What we aim for",
      titleAr: "ما نسعى إليه",
      contentEn: (
        <p>
          We aim for this storefront to meet the Web Content Accessibility Guidelines (WCAG) 2.2 at
          level AA. That is a target, not a statement of conformance: we do not claim that every page
          meets every criterion.
        </p>
      ),
      contentAr: (
        <p>
          نسعى إلى أن يستوفي هذا المتجر إرشادات الوصول إلى محتوى الويب (WCAG) 2.2 بالمستوى AA. وهذا
          هدف وليس بيان مطابقة: فنحن لا ندّعي أن كل صفحة تستوفي كل معيار.
        </p>
      ),
    },
    {
      id: "supported",
      titleEn: "What is supported",
      titleAr: "ما هو مدعوم",
      contentEn: (
        <ul className="list-disc ps-5 space-y-1">
          <li>Keyboard use, including a link that skips past the header to the main content.</li>
          <li>A visible outline around the control that has keyboard focus.</li>
          <li>Your device&apos;s reduced-motion setting, which turns down animation.</li>
          <li>A dark theme that follows your device setting and can be switched by hand.</li>
          <li>Arabic with a right-to-left layout, switched from the header.</li>
        </ul>
      ),
      contentAr: (
        <ul className="list-disc ps-5 space-y-1">
          <li>الاستخدام بلوحة المفاتيح، مع رابط لتخطي الترويسة إلى المحتوى الرئيسي.</li>
          <li>إطار ظاهر حول العنصر الذي عليه تركيز لوحة المفاتيح.</li>
          <li>إعداد تقليل الحركة في جهازكم، فتُخفَّف الحركات.</li>
          <li>مظهر داكن يتبع إعداد جهازكم ويمكن تبديله يدويًا.</li>
          <li>اللغة العربية بتخطيط من اليمين إلى اليسار، ويمكن التبديل إليها من الترويسة.</li>
        </ul>
      ),
    },
    {
      id: "report",
      titleEn: "Report a barrier",
      titleAr: "الإبلاغ عن عائق",
      contentEn: (
        <>
          <p>
            If something on {name} stops you, open a ticket in the{" "}
            <Link href="/support" className={LINK}>
              support portal
            </Link>{" "}
            (opening a ticket needs you to be signed in). Say which page it was, what you were trying
            to do and which browser or assistive technology you use.
          </p>
          <p>
            {mail ? (
              <>Without an account, write to {mail}.</>
            ) : (
              <>
                Without an account, see the{" "}
                <Link href="/contact" className={LINK}>
                  contact page
                </Link>
                .
              </>
            )}
          </p>
        </>
      ),
      contentAr: (
        <>
          <p>
            إذا أعاقكم شيء في {name}، فافتحوا تذكرة في{" "}
            <Link href="/support" className={LINK}>
              بوابة الدعم
            </Link>{" "}
            (يتطلب فتح التذكرة تسجيل الدخول). واذكروا الصفحة وما كنتم تحاولون فعله والمتصفح أو
            التقنية المساعدة التي تستخدمونها.
          </p>
          <p>
            {mail ? (
              <>ومن دون حساب، راسلونا على {mail}.</>
            ) : (
              <>
                ومن دون حساب، راجعوا{" "}
                <Link href="/contact" className={LINK}>
                  صفحة الاتصال
                </Link>
                .
              </>
            )}
          </p>
        </>
      ),
    },
  ];

  return (
    <MainLayout>
      <PolicyShell
        isAr={isAr}
        eyebrowEn="Accessibility"
        eyebrowAr="إمكانية الوصول"
        titleEn="Accessibility"
        titleAr="إمكانية الوصول"
        descriptionEn="What we aim for, what the storefront supports and how to report a barrier."
        descriptionAr="ما الذي نسعى إليه، وما يدعمه المتجر، وكيف تبلغون عن عائق."
        sections={sections}
      />
    </MainLayout>
  );
}
