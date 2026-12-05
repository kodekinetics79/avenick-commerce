"use client";

import * as React from "react";
import { Button, Field, Input, Surface } from "@avenick/ui";
import { useB2BT } from "@/components/b2b/use-b2b-t";
import type { B2BKey } from "@/components/b2b/messages";
import { completeCompanyAction, type CompleteCompanyResult } from "./actions";

const INDUSTRIES = [
  ["INDUSTRIAL_SUPPLIES", "companyComplete.industry.industrial"], ["ELECTRONICS", "companyComplete.industry.electronics"],
  ["OFFICE_SUPPLIES", "companyComplete.industry.office"], ["SAFETY_PPE", "companyComplete.industry.safety"],
  ["FOOD_HOSPITALITY", "companyComplete.industry.food"], ["BUILDING_MATERIALS", "companyComplete.industry.building"],
  ["HEALTHCARE", "companyComplete.industry.healthcare"], ["RETAIL", "companyComplete.industry.retail"], ["MANUFACTURING", "companyComplete.industry.manufacturing"],
  ["TECHNOLOGY", "companyComplete.industry.technology"], ["OTHER", "companyComplete.industry.other"],
] as const;
const SIZES = [["MICRO", "companyComplete.size.micro"], ["SMALL", "companyComplete.size.small"], ["MEDIUM", "companyComplete.size.medium"], ["LARGE", "companyComplete.size.large"], ["ENTERPRISE", "companyComplete.size.enterprise"]] as const;
const COUNTRIES = [["AE", "sites.country.AE"], ["SA", "sites.country.SA"], ["QA", "sites.country.QA"], ["KW", "sites.country.KW"], ["OM", "sites.country.OM"], ["BH", "sites.country.BH"]] as const;

type CompanyDefaults = { nameEn: string; nameAr: string | null; crNumber: string | null; vatNumber: string | null; industry: string; size: string; country: string; city: string };

function Row({ name, label, error, required, ...props }: { name: string; label: string; error?: string; required?: boolean } & React.ComponentProps<typeof Input>) {
  const id = `complete-company-${name}`;
  return <Field id={id} label={label} error={error} required={required}>{(a11y) => <Input {...a11y} name={name} required={required} {...props} />}</Field>;
}

export function CompanyCompletionForm({ company }: { company: CompanyDefaults }) {
  const t = useB2BT();
  const [result, setResult] = React.useState<CompleteCompanyResult | null>(null);
  const [pending, setPending] = React.useState(false);
  async function submit(data: FormData) {
    setPending(true);
    setResult(null);
    try { setResult(await completeCompanyAction(data)); }
    catch { setResult({ ok: false, error: t("companyComplete.error.network") }); }
    finally { setPending(false); }
  }
  const selectClass = "h-11 w-full border border-input bg-surface-1 px-3 text-ui text-ink-1 outline-none focus-visible:ring-2 focus-visible:ring-ring";
  return (
    <Surface rung={2} className="p-5 sm:p-6">
      <form action={submit} className="grid gap-x-4 sm:grid-cols-2">
        <div className="sm:col-span-2"><Row name="nameEn" label={t("companyComplete.field.nameEn")} required defaultValue={company.nameEn} error={result?.fieldErrors?.nameEn} /></div>
        <div className="sm:col-span-2"><Row name="nameAr" label={t("companyComplete.field.nameAr")} dir="rtl" defaultValue={company.nameAr ?? ""} error={result?.fieldErrors?.nameAr} /></div>
        <Row name="crNumber" label={t("companyComplete.field.cr")} required defaultValue={company.crNumber ?? ""} error={result?.fieldErrors?.crNumber} />
        <Row name="vatNumber" label={t("companyComplete.field.vat")} defaultValue={company.vatNumber ?? ""} error={result?.fieldErrors?.vatNumber} />
        <Field id="complete-company-industry" label={t("companyComplete.field.industry")} required error={result?.fieldErrors?.industry}>{(a11y) => <select {...a11y} className={selectClass} name="industry" defaultValue={company.industry}>{INDUSTRIES.map(([v, key]) => <option key={v} value={v}>{t(key as B2BKey)}</option>)}</select>}</Field>
        <Field id="complete-company-size" label={t("companyComplete.field.size")} required error={result?.fieldErrors?.size}>{(a11y) => <select {...a11y} className={selectClass} name="size" defaultValue={company.size}>{SIZES.map(([v, key]) => <option key={v} value={v}>{t(key as B2BKey)}</option>)}</select>}</Field>
        <Field id="complete-company-country" label={t("companyComplete.field.country")} required error={result?.fieldErrors?.country}>{(a11y) => <select {...a11y} className={selectClass} name="country" defaultValue={company.country}>{COUNTRIES.map(([v, key]) => <option key={v} value={v}>{t(key as B2BKey)}</option>)}</select>}</Field>
        <Row name="city" label={t("companyComplete.field.city")} required defaultValue={company.city} autoComplete="address-level2" error={result?.fieldErrors?.city} />
        {result?.error && <p role="alert" className="u-meta sm:col-span-2 rounded-nested border border-danger-rule bg-danger/10 px-3 py-2 text-danger-ink">{result.error}</p>}
        <div className="mt-2 sm:col-span-2"><Button type="submit" disabled={pending}>{pending ? t("companyComplete.submitting") : t("companyComplete.submit")}</Button></div>
      </form>
    </Surface>
  );
}
