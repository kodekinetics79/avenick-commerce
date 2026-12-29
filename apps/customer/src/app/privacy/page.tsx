import { cookies } from "next/headers";
import Link from "next/link";
import { MainLayout } from "@/components/layout/main-layout";
import { PolicyShell, type PolicySection } from "@/components/legal/policy-shell";
import { platformContacts, platformName } from "@avenick/utils/portal-config";
import { canonicalFor } from "@/lib/page-metadata";

export async function generateMetadata() {
  const isAr = (await cookies()).get("AVENICK_LOCALE")?.value === "ar";
  return {
    ...canonicalFor("/privacy"),
    title: isAr ? "سياسة الخصوصية" : `Privacy Policy`,
    description: isAr ? "ما البيانات الشخصية والتجارية التي تُجمع، ومن يعالجها، وكيف تسألون عنها." : `What personal and business data ${platformName()} collects, who processes it and how to ask about it.`,
  };
}

export const dynamic = "force-dynamic";

/**
 * Built per request rather than at module load because the contact address is
 * deployment configuration (platformContacts) and must never be typed into the
 * policy. With no address configured, the policy points at the support portal
 * — the one contact channel this codebase actually operates.
 */
function buildSections(privacyEmail: string | null): PolicySection[] {
  const name = platformName();
  const emailLink = privacyEmail ? (
    <a href={`mailto:${privacyEmail}`} className="u-focus rounded-nested font-medium text-primary-ink hover:underline">{privacyEmail}</a>
  ) : null;
  const supportLink = (ar: boolean) => (
    <Link href="/support" className="u-focus rounded-nested font-medium text-primary-ink hover:underline">{ar ? "بوابة الدعم الفني" : "support portal"}</Link>
  );
  const cookiesLink = (ar: boolean) => (
    <Link href="/cookies" className="u-focus rounded-nested font-medium text-primary-ink hover:underline">{ar ? "سياسة ملفات تعريف الارتباط" : "Cookies Policy"}</Link>
  );
  return [
  {
    id: "intro",
    titleEn: "1. Introduction",
    titleAr: "١. مقدمة",
    contentEn: (
      <>
        <p>Welcome to {name}. We are committed to protecting your personal and business data. This Privacy Policy explains how we collect, use, disclose, and safeguard your information when you visit our website, use our B2B procurement platform, or purchase products from us.</p>
      </>
    ),
    contentAr: (
      <>
        <p>مرحباً بكم في {name}. نحن ملتزمون بحماية بياناتكم الشخصية والتجارية. توضح سياسة الخصوصية هذه كيفية جمع معلوماتكم واستخدامها والإفصاح عنها وحمايتها عند زيارتكم لموقعنا أو استخدام منصة المشتريات الخاصة بنا.</p>
      </>
    ),
  },
  {
    id: "data-collection",
    titleEn: "2. Information we collect",
    titleAr: "٢. المعلومات التي نجمعها",
    contentEn: (
      <>
        <p>We collect information that you provide directly to us when creating an account, placing an order, or submitting a Request for Quotation (RFQ). This includes:</p>
        <ul className="list-disc ps-5 space-y-1 mt-2">
          <li><strong>Personal Information:</strong> Name, email address, phone number, and password.</li>
          <li><strong>Business Details:</strong> Company name, Commercial Registration (CR) number, VAT registration number (optional), size, and industry.</li>
          <li><strong>Transaction Details:</strong> Payment terms, delivery sites, purchase orders, quotes, and billing history.</li>
          <li><strong>What you write to us:</strong> Support tickets and product reviews.</li>
          <li><strong>Technical data:</strong> IP address and browser or device details, recorded with sign-in sessions, verification codes and some account actions.</li>
        </ul>
      </>
    ),
    contentAr: (
      <>
        <p>نقوم بجمع المعلومات التي تقدمونها لنا مباشرة عند إنشاء حساب، أو تقديم طلب شراء، أو إرسال طلب عرض أسعار (RFQ). ويشمل ذلك:</p>
        <ul className="list-disc ps-5 space-y-1 mt-2">
          <li><strong>معلومات شخصية:</strong> الاسم، عنوان البريد الإلكتروني، رقم الهاتف، وكلمة المرور.</li>
          <li><strong>تفاصيل العمل التجاري:</strong> اسم الشركة، رقم السجل التجاري (CR)، رقم التسجيل في ضريبة القيمة المضافة (اختياري)، حجم الشركة، ومجال الصناعة.</li>
          <li><strong>تفاصيل المعاملات:</strong> شروط الدفع، مواقع التسليم، أوامر الشراء، عروض الأسعار، وتاريخ الفواتير.</li>
          <li><strong>ما تكتبونه إلينا:</strong> تذاكر الدعم ومراجعات المنتجات.</li>
          <li><strong>بيانات تقنية:</strong> عنوان IP وتفاصيل المتصفح أو الجهاز، وتُسجَّل مع جلسات تسجيل الدخول ورموز التحقق وبعض إجراءات الحساب.</li>
        </ul>
      </>
    ),
  },
  {
    id: "data-use",
    titleEn: "3. How we use your information",
    titleAr: "٣. كيفية استخدام معلوماتكم",
    contentEn: (
      <>
        <p>We process your data to deliver a secure, efficient trading environment. Specifically, we use it to:</p>
        <ul className="list-disc ps-5 space-y-1 mt-2">
          <li>Facilitate RFQ distribution, quote comparisons, and order fulfillment.</li>
          <li>Apply the payment terms already approved and recorded on your company account.</li>
          <li>Send transactional updates, security alerts, and customer support messages.</li>
          <li>Comply with tax regulations and applicable trade laws.</li>
        </ul>
      </>
    ),
    contentAr: (
      <>
        <p>نقوم بمعالجة بياناتكم لتوفير بيئة تجارية آمنة وفعالة. وبشكل خاص، نستخدمها لـ:</p>
        <ul className="list-disc ps-5 space-y-1 mt-2">
          <li>تسهيل توزيع طلبات عروض الأسعار، ومقارنة العروض، وتلبية الطلبات.</li>
          <li>تطبيق شروط الدفع المعتمدة والمسجلة مسبقاً في حساب شركتكم.</li>
          <li>إرسال تحديثات المعاملات، وتنبيهات الأمان، ورسائل دعم العملاء.</li>
          <li>الامتثال للأنظمة الضريبية وقوانين التجارة المعمول بها.</li>
        </ul>
      </>
    ),
  },
  {
    id: "gcc-compliance",
    titleEn: "4. Privacy laws and compliance",
    titleAr: "٤. قوانين الخصوصية والامتثال لها",
    contentEn: (
      <>
        <p>We apply data-security controls and assess legal obligations according to the customer, processing, and hosting jurisdictions that actually apply:</p>
        <ul className="list-disc ps-5 space-y-2 mt-2">
          <li><strong>Jurisdiction:</strong> Applicable privacy requirements are confirmed during customer onboarding and contracting.</li>
          <li><strong>Data location:</strong> The services that process data are listed below. Ask through support where they keep it.</li>
          <li><strong>No implied certification:</strong> Operating this platform does not in itself represent legal or regulatory certification in any country.</li>
        </ul>
      </>
    ),
    contentAr: (
      <>
        <p>نطبق ضوابط أمن البيانات ونحدد الالتزامات القانونية وفقاً لبلد العميل ومكان المعالجة والاستضافة الفعلي:</p>
        <ul className="list-disc ps-5 space-y-2 mt-2">
          <li><strong>الاختصاص القانوني:</strong> يتم تأكيد متطلبات الخصوصية أثناء إعداد حساب العميل والتعاقد.</li>
          <li><strong>موقع البيانات:</strong> الخدمات التي تعالج البيانات مذكورة أدناه. استفسروا عبر الدعم عن مكان حفظها.</li>
          <li><strong>لا اعتماد ضمني:</strong> تشغيل هذه المنصة لا يعني بذاته اعتماداً قانونياً أو تنظيمياً في أي دولة.</li>
        </ul>
      </>
    ),
  },
  {
    // Each name is one this repository actually calls or deploys to:
    // apps/customer/vercel.json, render.yaml, DEPLOYMENT.md (Neon),
    // packages/auth redis-rate-limit-store (Upstash; keys carry the address or
    // email), lib/email.ts (Resend), the Google Fonts links in app/layout.tsx,
    // and next.config.mjs remotePatterns (images load from their own host).
    id: "processors",
    titleEn: "5. Who processes your data",
    titleAr: "٥. من يعالج بياناتكم",
    contentEn: (
      <>
        <p>{name} runs on services operated by others:</p>
        <ul className="list-disc ps-5 space-y-1 mt-2">
          <li><strong>Vercel</strong> hosts the storefront.</li>
          <li><strong>Render</strong> runs background processing, and can host the portals where that setup is chosen.</li>
          <li><strong>Neon</strong> hosts the database.</li>
          <li><strong>Upstash</strong>, where configured, holds short-lived records that limit repeated requests. Their keys can include your network address, email address or account ID.</li>
          <li><strong>Resend</strong> delivers the emails the platform sends you, so it receives your email address and the message.</li>
          <li><strong>Google Fonts</strong> serves the typefaces, so your browser requests them from Google.</li>
          <li>Some product images load from the host that serves them, such as a manufacturer&apos;s website, which receives that request from your browser.</li>
        </ul>
        <p>Where a deployment switches on monitoring, technical logs and performance traces are also sent to a monitoring service.</p>
      </>
    ),
    contentAr: (
      <>
        <p>تعمل {name} على خدمات تشغّلها جهات أخرى:</p>
        <ul className="list-disc ps-5 space-y-1 mt-2">
          <li><strong>Vercel</strong> تستضيف المتجر.</li>
          <li><strong>Render</strong> تشغّل المعالجة في الخلفية، ويمكنها استضافة البوابات عند اختيار هذا الإعداد.</li>
          <li><strong>Neon</strong> تستضيف قاعدة البيانات.</li>
          <li><strong>Upstash</strong>، عند تهيئتها، تحفظ سجلات قصيرة الأجل للحد من تكرار الطلبات، وقد تتضمن مفاتيحها عنوان شبكتكم أو بريدكم الإلكتروني أو معرّف حسابكم.</li>
          <li><strong>Resend</strong> ترسل رسائل البريد التي تصدرها المنصة إليكم، فتتلقى عنوان بريدكم ونص الرسالة.</li>
          <li><strong>Google Fonts</strong> تقدّم الخطوط، فيطلبها متصفحكم من Google.</li>
          <li>تُحمَّل بعض صور المنتجات من الخادم الذي يستضيفها، كموقع الشركة المصنّعة، فيتلقى ذلك الخادم الطلب من متصفحكم.</li>
        </ul>
        <p>وعند تفعيل المراقبة في أحد الإعدادات، تُرسل أيضاً السجلات التقنية وبيانات تتبع الأداء إلى خدمة مراقبة.</p>
      </>
    ),
  },
  {
    id: "view-count",
    titleEn: "6. Product view counting",
    titleAr: "٦. احتساب مشاهدات المنتجات",
    contentEn: (
      <p>When a product page opens, the platform counts one view for that product and day. The stored count holds no account, network address or device detail, and nothing that identifies you. The {cookiesLink(false)} describes the short-lived records that stop repeat counting.</p>
    ),
    contentAr: (
      <p>عند فتح صفحة منتج، تحتسب المنصة مشاهدة واحدة لذلك المنتج في ذلك اليوم. ولا يتضمن العدد المخزَّن أي حساب أو عنوان شبكة أو بيانات جهاز، ولا يتضمن أي شيء يدل على هويتكم. وتوضّح {cookiesLink(true)} السجلات قصيرة الأجل التي تمنع تكرار الاحتساب.</p>
    ),
  },
  {
    id: "user-rights",
    titleEn: "7. Your data rights",
    titleAr: "٧. حقوق البيانات الخاصة بكم",
    contentEn: (
      <>
        <p>You can ask to access, correct or delete your personal data. If you are signed in, you can download your data from your account page.</p>
        <p>To ask for correction or deletion, open a ticket in the {supportLink(false)}{emailLink ? <> or email {emailLink}</> : null}. Deletion is carried out by an administrator: it removes your name, email address, phone number and saved addresses, and the text of your reviews and support tickets. Records such as orders, quote requests and messages to suppliers are kept. Support tickets and replies you wrote on behalf of a seller business are kept.</p>
        <p><strong>People in Saudi Arabia:</strong> you can ask to access, correct or delete your personal data under the Personal Data Protection Law, through the same routes.</p>
      </>
    ),
    contentAr: (
      <>
        <p>يمكنكم طلب الوصول إلى بياناتكم الشخصية أو تصحيحها أو حذفها. وبعد تسجيل الدخول، يمكنكم تنزيل بياناتكم من صفحة حسابكم.</p>
        <p>لطلب التصحيح أو الحذف، افتحوا تذكرة في {supportLink(true)}{emailLink ? <> أو راسلونا عبر {emailLink}</> : null}. ويتولى أحد المسؤولين تنفيذ الحذف، فيُزيل الاسم والبريد الإلكتروني ورقم الهاتف والعناوين المحفوظة ونص مراجعاتكم وتذاكر الدعم. وتبقى سجلات مثل الطلبات وطلبات عروض الأسعار والرسائل إلى الموردين. وتبقى أيضًا تذاكر الدعم والردود التي كتبتموها نيابةً عن منشأة بائعة.</p>
        <p><strong>للمقيمين في المملكة العربية السعودية:</strong> يمكنكم طلب الوصول إلى بياناتكم الشخصية أو تصحيحها أو حذفها بموجب نظام حماية البيانات الشخصية، عبر القنوات نفسها.</p>
      </>
    ),
  },
  {
    id: "support",
    titleEn: "8. Questions and support",
    titleAr: "٨. الأسئلة والدعم الفني",
    contentEn: (
      <>
        <p>If you have any questions about this Privacy Policy or how your data is treated, {emailLink ? <>email {emailLink} or </> : null}open a ticket in our {supportLink(false)}.</p>
      </>
    ),
    contentAr: (
      <>
        <p>إذا كانت لديكم أي استفسارات حول سياسة الخصوصية هذه أو كيفية التعامل مع بياناتكم، {emailLink ? <>راسلونا عبر {emailLink} أو </> : null}افتحوا تذكرة في {supportLink(true)}.</p>
      </>
    ),
  },
  ];
}

export default async function PrivacyPage() {
  const cookieStore = await cookies();
  const locale = cookieStore.get("AVENICK_LOCALE")?.value ?? "en";
  const isAr = locale === "ar";
  const SECTIONS = buildSections(platformContacts().privacy);

  // The layout is <PolicyShell>, shared with every other information page; see
  // the note there on why a policy is one ruled sheet rather than a card per
  // section. No "last updated" date is typed, because nothing records one — the
  // shell's default dateline says so.
  return (
    <MainLayout>
      <PolicyShell
        isAr={isAr}
        eyebrowEn="Legal"
        eyebrowAr="الشؤون القانونية"
        titleEn="Privacy Policy"
        titleAr="سياسة الخصوصية"
        descriptionEn="What personal and business data is collected, who processes it and how to ask about it."
        descriptionAr="ما البيانات الشخصية والتجارية التي تُجمع، ومن يعالجها، وكيف تسألون عنها."
        sections={SECTIONS}
      />
    </MainLayout>
  );
}
