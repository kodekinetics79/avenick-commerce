"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { CheckCircle2, MailPlus } from "lucide-react";
import { Button, Field, Input, Surface } from "@avenick/ui";
import {
  createSellerInvitationAction,
  type CreateSellerInvitationResult,
} from "./actions";

const COUNTRIES = [
  ["AE", "United Arab Emirates", "الإمارات العربية المتحدة"], ["SA", "Saudi Arabia", "المملكة العربية السعودية"], ["QA", "Qatar", "قطر"],
  ["KW", "Kuwait", "الكويت"], ["OM", "Oman", "عُمان"], ["BH", "Bahrain", "البحرين"],
] as const;

const SELLER_TYPES = [
  ["DISTRIBUTOR", "Distributor", "موزّع"], ["IMPORTER", "Importer", "مستورد"],
  ["MANUFACTURER", "Manufacturer", "مصنّع"], ["RETAILER", "Retailer", "تاجر تجزئة"],
] as const;

const COPY = {
  en: {
    heading: "Business and owner identity", note: "No password is collected here. Email delivery must be configured and accepted by the provider or every new record is rolled back.",
    businessEn: "Business name (English)", businessAr: "Business name (Arabic) — optional", cr: "Commercial registration number", vat: "VAT number — optional",
    type: "Seller type", country: "Country", city: "City", first: "Owner first name", last: "Owner last name", email: "Owner email", phone: "Owner phone — optional", language: "Invitation language",
    english: "English", arabic: "Arabic", success: "Invitation accepted for delivery", pending: "is pending review. A single-use setup link was submitted to", suffix: "; the owner can set a password and upload the required documents in the seller portal.",
    review: "Review pending sellers", submit: "Create pending seller & send setup email", submitting: "Creating and sending…", network: "The admin portal could not reach the server. No seller account was saved.",
  },
  ar: {
    heading: "هوية النشاط والمالك", note: "لا تُجمع كلمة مرور هنا. يجب تهيئة تسليم البريد وقبول المزوّد للرسالة، وإلا تُلغى كل السجلات الجديدة.",
    businessEn: "اسم النشاط (بالإنجليزية)", businessAr: "اسم النشاط (بالعربية) — اختياري", cr: "رقم السجل التجاري", vat: "الرقم الضريبي — اختياري",
    type: "نوع البائع", country: "الدولة", city: "المدينة", first: "الاسم الأول للمالك", last: "اسم عائلة المالك", email: "بريد المالك", phone: "هاتف المالك — اختياري", language: "لغة الدعوة",
    english: "الإنجليزية", arabic: "العربية", success: "قُبلت الدعوة للتسليم", pending: "قيد المراجعة. أُرسل رابط إعداد أحادي الاستخدام إلى", suffix: "؛ ويمكن للمالك إعداد كلمة المرور وتحميل المستندات المطلوبة في بوابة البائع.",
    review: "مراجعة البائعين المعلّقين", submit: "إنشاء بائع معلّق وإرسال رسالة الإعداد", submitting: "جارٍ الإنشاء والإرسال…", network: "تعذر على بوابة الإدارة الوصول إلى الخادم. لم يُحفظ حساب بائع.",
  },
} as const;

function Row({
  name,
  label,
  required,
  error,
  ...input
}: { name: string; label: string; required?: boolean; error?: string } & React.ComponentProps<typeof Input>) {
  const id = `new-seller-${name}`;
  return (
    <Field id={id} label={label} required={required} error={error}>
      {(a11y) => <Input {...a11y} name={name} required={required} {...input} />}
    </Field>
  );
}

export function SellerInvitationForm({ locale }: { locale: "ar" | "en" }) {
  const t = COPY[locale];
  const [result, setResult] = useState<CreateSellerInvitationResult | null>(null);
  const [pending, setPending] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);

  async function submit(formData: FormData) {
    setPending(true);
    setResult(null);
    try {
      const next = await createSellerInvitationAction(formData);
      setResult(next);
      if (next.ok) formRef.current?.reset();
    } catch {
      setResult({ ok: false, error: t.network });
    } finally {
      setPending(false);
    }
  }

  return (
    <Surface rung={2} className="p-5 sm:p-6">
      <div className="mb-5 flex items-start gap-3">
        <MailPlus className="mt-0.5 h-5 w-5 shrink-0 text-accent-ink" aria-hidden="true" />
        <div>
          <h2 className="u-h3 text-ink-1">{t.heading}</h2>
          <p className="u-meta mt-1 max-w-prose text-ink-2">
            {t.note}
          </p>
        </div>
      </div>

      <form ref={formRef} action={submit} className="grid gap-x-4 sm:grid-cols-2">
        <input type="hidden" name="adminLocale" value={locale} />
        <div className="sm:col-span-2">
          <Row name="businessNameEn" label={t.businessEn} required autoComplete="organization" error={result?.fieldErrors?.businessNameEn} />
        </div>
        <div className="sm:col-span-2">
          <Row name="businessNameAr" label={t.businessAr} dir="rtl" error={result?.fieldErrors?.businessNameAr} />
        </div>
        <Row name="crNumber" label={t.cr} required autoComplete="off" error={result?.fieldErrors?.crNumber} />
        <Row name="vatNumber" label={t.vat} autoComplete="off" error={result?.fieldErrors?.vatNumber} />
        <Field id="new-seller-type" label={t.type} required error={result?.fieldErrors?.type}>
          {(a11y) => (
            <select {...a11y} name="type" required defaultValue="DISTRIBUTOR" className="h-11 w-full border border-input bg-surface-1 px-3 text-ui text-ink-1 outline-none focus-visible:ring-2 focus-visible:ring-ring">
              {SELLER_TYPES.map(([value, en, ar]) => <option key={value} value={value}>{locale === "ar" ? ar : en}</option>)}
            </select>
          )}
        </Field>
        <Field id="new-seller-country" label={t.country} required error={result?.fieldErrors?.country}>
          {(a11y) => (
            <select {...a11y} name="country" required defaultValue="AE" className="h-11 w-full border border-input bg-surface-1 px-3 text-ui text-ink-1 outline-none focus-visible:ring-2 focus-visible:ring-ring">
              {COUNTRIES.map(([value, en, ar]) => <option key={value} value={value}>{locale === "ar" ? ar : en}</option>)}
            </select>
          )}
        </Field>
        <Row name="city" label={t.city} required autoComplete="address-level2" error={result?.fieldErrors?.city} />
        <div aria-hidden="true" />
        <Row name="ownerFirstName" label={t.first} required autoComplete="given-name" error={result?.fieldErrors?.ownerFirstName} />
        <Row name="ownerLastName" label={t.last} required autoComplete="family-name" error={result?.fieldErrors?.ownerLastName} />
        <div className="sm:col-span-2">
          <Row name="ownerEmail" label={t.email} required type="email" autoComplete="email" error={result?.fieldErrors?.ownerEmail} />
        </div>
        <Row name="phone" label={t.phone} type="tel" autoComplete="tel" error={result?.fieldErrors?.phone} />
        <Field id="new-seller-language" label={t.language} required error={result?.fieldErrors?.language}>
          {(a11y) => (
            <select {...a11y} name="language" required defaultValue="EN" className="h-11 w-full border border-input bg-surface-1 px-3 text-ui text-ink-1 outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <option value="EN">{t.english}</option>
              <option value="AR">{t.arabic}</option>
            </select>
          )}
        </Field>

        {result?.error && (
          <p role="alert" className="u-meta sm:col-span-2 rounded-nested border border-danger-rule bg-danger/10 px-3 py-2 text-danger-ink">{result.error}</p>
        )}
        {result?.ok && (
          <div role="status" className="sm:col-span-2 rounded-nested border border-success-rule bg-success/10 p-4">
            <p className="u-ui flex items-center gap-2 font-medium text-success-ink">
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" /> {t.success}
            </p>
            <p className="u-meta mt-1 text-ink-2">
              {result.businessName} {t.pending} {result.ownerEmail}{t.suffix}
            </p>
            {result.warning && <p className="u-meta mt-2 text-warning-ink">{result.warning}</p>}
            <Link href="/sellers?status=PENDING_REVIEW" className="u-focus mt-2 inline-block rounded-nested text-ui font-medium text-primary-ink hover:underline">
              {t.review}
            </Link>
          </div>
        )}

        <div className="mt-2 sm:col-span-2">
          <Button type="submit" disabled={pending}>{pending ? t.submitting : t.submit}</Button>
        </div>
      </form>
    </Surface>
  );
}
