import { cookies } from "next/headers";
import Link from "next/link";
import { MainLayout } from "@/components/layout/main-layout";
import { PolicyShell, type PolicySection } from "@/components/legal/policy-shell";
import { companyHeadquarters, companyRegistration, formatAddress, gccOffices, gccTradingEntity } from "@/lib/company";
import { platformContacts, platformName } from "@avenick/utils/portal-config";
import { canonicalFor } from "@/lib/page-metadata";

export async function generateMetadata() {
  const isAr = (await cookies()).get("AVENICK_LOCALE")?.value === "ar";
  return {
    ...canonicalFor("/contact"),
    title: isAr ? "اتصل بنا" : "Contact",
    description: isAr ? "أين ترسل استفسارك أو إشعارك القانوني أو طلب الخصوصية، ومن هي الشركة." : `How to reach ${platformName()} — support, legal and privacy contacts, and the company address.`,
  };
}

export const dynamic = "force-dynamic";

/**
 * Contact.
 *
 * WHAT THIS PAGE REFUSES TO DO. It does not print a phone number, a WhatsApp
 * line, office hours or a response-time promise, because nothing in this system
 * records any of them. "We reply within 24 hours" is the cheapest sentence on
 * any contact page and the one most likely to be false; the support portal
 * shows the status actually recorded against a ticket, so the page sends people
 * there instead of guaranteeing a window.
 *
 * Addresses and mailboxes are configuration, never typed here — see
 * @/lib/company and portal-config. Where a mailbox is unconfigured the section
 * points at the support portal rather than rendering a dead mailto:.
 */
export default async function ContactPage() {
  const isAr = ((await cookies()).get("AVENICK_LOCALE")?.value ?? "en") === "ar";
  const name = platformName();
  const { support, legal, privacy } = platformContacts();
  const hq = companyHeadquarters();
  const gcc = gccTradingEntity();
  const offices = gccOffices();
  const { crNumber, vatNumber } = companyRegistration();

  const registration = (ar: boolean) =>
    crNumber || vatNumber ? (
      <p>
        {crNumber ? (
          <>
            <strong className="text-ink-1">{ar ? "السجل التجاري" : "Commercial registration"}</strong>{" "}
            <span dir="ltr">{crNumber}</span>
            <br />
          </>
        ) : null}
        {vatNumber ? (
          <>
            <strong className="text-ink-1">{ar ? "الرقم الضريبي" : "VAT registration"}</strong>{" "}
            <span dir="ltr">{vatNumber}</span>
          </>
        ) : null}
      </p>
    ) : null;

  /* Offices are a list of places, so they are marked up as one. A <ul> is what
     a screen reader announces with a count — "list, 3 items" — where three
     stacked <p>s are three unrelated paragraphs. */
  const officeList = (ar: boolean) => (
    <ul className="flex flex-col gap-1">
      {offices.map((office) => (
        <li key={`${office.city}-${office.country}`}>
          <span className="text-ink-1">{ar ? office.cityAr ?? office.city : office.city}</span>
          <span className="text-ink-3"> · {ar ? office.countryAr ?? office.country : office.country}</span>
        </li>
      ))}
    </ul>
  );

  const mail = (addr: string) => (
    <a href={`mailto:${addr}`} className="u-focus rounded-nested font-medium text-primary-ink hover:underline">
      {addr}
    </a>
  );
  const supportLink = (
    <Link href="/support" className="u-focus rounded-nested font-medium text-primary-ink hover:underline">
      {isAr ? "بوابة الدعم" : "the support portal"}
    </Link>
  );

  const sections: PolicySection[] = [
    {
      id: "support",
      titleEn: "Support",
      titleAr: "الدعم",
      contentEn: (
        <>
          <p>
            Open a ticket through {supportLink}. A ticket carries a status you can follow, which an
            email thread does not.
          </p>
          {support ? <p>You can also write to {mail(support)}.</p> : null}
          <p>
            For a question about a specific order, enter its order reference in the ticket. When the
            reference matches one of your orders, a supplier on that order can also see the ticket.
          </p>
        </>
      ),
      contentAr: (
        <>
          <p>
            افتح تذكرة عبر {supportLink}. التذكرة تحمل حالة يمكنك متابعتها، بخلاف رسالة البريد.
          </p>
          {support ? <p>ويمكنك أيضًا المراسلة على {mail(support)}.</p> : null}
          <p>
            وللسؤال عن طلب بعينه، اكتب رقم مرجع الطلب في التذكرة. وعندما يطابق المرجع أحد طلباتك،
            يمكن لأحد مورّدي ذلك الطلب الاطلاع على التذكرة أيضًا.
          </p>
        </>
      ),
    },
    {
      id: "company",
      titleEn: "Company",
      titleAr: "الشركة",
      contentEn: (
        <>
          <p>
            <strong className="text-ink-1">Headquarters</strong>
            <br />
            {hq ? formatAddress(hq) : "Not configured for this deployment."}
          </p>
          <div>
            <strong className="text-ink-1">Gulf offices</strong>
            {offices.length > 0 ? officeList(false) : <p>Not configured for this deployment.</p>}
          </div>
          {gcc ? (
            <p>
              <strong className="text-ink-1">Trading entity</strong>
              <br />
              {gcc.legalName}
              <br />
              {gcc.line1}, {gcc.city}, {gcc.country}
            </p>
          ) : (
            // Deliberate. The operator has confirmed a GCC entity exists, but its
            // registered name has not been supplied, and a company name on a
            // contract page is the least survivable thing to guess. No page or
            // order confirmation names it either, so none is said to.
            <p>
              This site does not yet show the registered name of the trading entity for GCC orders.
              Ask through {supportLink} if you need it before ordering.
            </p>
          )}
          {registration(false)}
        </>
      ),
      contentAr: (
        <>
          <p>
            <strong className="text-ink-1">المقر الرئيسي</strong>
            <br />
            {hq ? formatAddress(hq) : "غير مهيأ لهذا النشر."}
          </p>
          <div>
            <strong className="text-ink-1">مكاتب الخليج</strong>
            {offices.length > 0 ? officeList(true) : <p>غير مهيأة لهذا النشر.</p>}
          </div>
          {gcc ? (
            <p>
              <strong className="text-ink-1">الكيان التجاري</strong>
              <br />
              {gcc.legalName}
              <br />
              {gcc.line1}، {gcc.city}، {gcc.country}
            </p>
          ) : (
            <p>
              لا يعرض هذا الموقع بعد الاسم المسجَّل للكيان التجاري لطلبات الخليج. إذا احتجتم إليه قبل
              الطلب فاستفسروا عبر {supportLink}.
            </p>
          )}
          {registration(true)}
        </>
      ),
    },
    {
      id: "legal",
      titleEn: "Legal and privacy",
      titleAr: "الشؤون القانونية والخصوصية",
      contentEn: (
        <>
          <p>
            Legal notices: {legal ? mail(legal) : <>via {supportLink}</>}.
          </p>
          <p>
            Data protection and privacy requests: {privacy ? mail(privacy) : <>via {supportLink}</>}. What
            {" "}{name} stores and why is set out in the{" "}
            <Link href="/privacy" className="u-focus rounded-nested font-medium text-primary-ink hover:underline">
              privacy policy
            </Link>
            .
          </p>
        </>
      ),
      contentAr: (
        <>
          <p>
            الإشعارات القانونية: {legal ? mail(legal) : <>عبر {supportLink}</>}.
          </p>
          <p>
            طلبات حماية البيانات والخصوصية: {privacy ? mail(privacy) : <>عبر {supportLink}</>}. وما
            تحتفظ به {name} ولماذا موضّح في{" "}
            <Link href="/privacy" className="u-focus rounded-nested font-medium text-primary-ink hover:underline">
              سياسة الخصوصية
            </Link>
            .
          </p>
        </>
      ),
    },
    {
      id: "selling",
      titleEn: "Selling on the platform",
      titleAr: "البيع عبر المنصة",
      contentEn: (
        // Not "reviewed — including the commercial registration": no document
        // check stands between an application and a live storefront. See the
        // note on the suppliers section of /about.
        <p>
          Suppliers apply through the seller portal, and a storefront goes live only when the
          platform activates it.
        </p>
      ),
      contentAr: (
        <p>
          يتقدّم الموردون عبر بوابة البائعين، ولا يظهر أي متجر إلا حين تفعّله المنصة.
        </p>
      ),
    },
  ];

  return (
    <MainLayout>
      <PolicyShell
        isAr={isAr}
        eyebrowEn="Contact"
        eyebrowAr="اتصل بنا"
        titleEn={`Contact ${name}`}
        titleAr={`التواصل مع ${name}`}
        descriptionEn="Where to send a question, a legal notice or a privacy request, and who the company is."
        descriptionAr="أين ترسل استفسارك أو إشعارك القانوني أو طلب الخصوصية، ومن هي الشركة."
        sections={sections}
        datelineEn="Addresses and mailboxes are read from this deployment's configuration"
        datelineAr="تُقرأ العناوين وصناديق البريد من إعدادات هذا النشر"
      />
    </MainLayout>
  );
}
