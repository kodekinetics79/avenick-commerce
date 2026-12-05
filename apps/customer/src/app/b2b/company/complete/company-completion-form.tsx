"use client";

import * as React from "react";
import { Button, Field, Input, Surface } from "@avenick/ui";
import { completeCompanyAction, type CompleteCompanyResult } from "./actions";

const INDUSTRIES = [
  ["INDUSTRIAL_SUPPLIES", "Industrial supplies"], ["ELECTRONICS", "Electronics"],
  ["OFFICE_SUPPLIES", "Office supplies"], ["SAFETY_PPE", "Safety & PPE"],
  ["FOOD_HOSPITALITY", "Food & hospitality"], ["BUILDING_MATERIALS", "Building materials"],
  ["HEALTHCARE", "Healthcare"], ["RETAIL", "Retail"], ["MANUFACTURING", "Manufacturing"],
  ["TECHNOLOGY", "Technology"], ["OTHER", "Other"],
] as const;
const SIZES = [["MICRO", "Micro (1–9)"], ["SMALL", "Small (10–49)"], ["MEDIUM", "Medium (50–249)"], ["LARGE", "Large (250–999)"], ["ENTERPRISE", "Enterprise (1,000+)"]] as const;
const COUNTRIES = [["AE", "United Arab Emirates"], ["SA", "Saudi Arabia"], ["QA", "Qatar"], ["KW", "Kuwait"], ["OM", "Oman"], ["BH", "Bahrain"]] as const;

type CompanyDefaults = { nameEn: string; nameAr: string | null; crNumber: string | null; vatNumber: string | null; industry: string; size: string; country: string; city: string };

function Row({ name, label, error, required, ...props }: { name: string; label: string; error?: string; required?: boolean } & React.ComponentProps<typeof Input>) {
  const id = `complete-company-${name}`;
  return <Field id={id} label={label} error={error} required={required}>{(a11y) => <Input {...a11y} name={name} required={required} {...props} />}</Field>;
}

export function CompanyCompletionForm({ company }: { company: CompanyDefaults }) {
  const [result, setResult] = React.useState<CompleteCompanyResult | null>(null);
  const [pending, setPending] = React.useState(false);
  async function submit(data: FormData) {
    setPending(true);
    setResult(null);
    try { setResult(await completeCompanyAction(data)); }
    catch { setResult({ ok: false, error: "The portal could not reach the server. Try again." }); }
    finally { setPending(false); }
  }
  const selectClass = "h-11 w-full border border-input bg-surface-1 px-3 text-ui text-ink-1 outline-none focus-visible:ring-2 focus-visible:ring-ring";
  return (
    <Surface rung={2} className="p-5 sm:p-6">
      <form action={submit} className="grid gap-x-4 sm:grid-cols-2">
        <div className="sm:col-span-2"><Row name="nameEn" label="Legal company name (English)" required defaultValue={company.nameEn} error={result?.fieldErrors?.nameEn} /></div>
        <div className="sm:col-span-2"><Row name="nameAr" label="Legal company name (Arabic) — optional" dir="rtl" defaultValue={company.nameAr ?? ""} error={result?.fieldErrors?.nameAr} /></div>
        <Row name="crNumber" label="Commercial registration number" required defaultValue={company.crNumber ?? ""} error={result?.fieldErrors?.crNumber} />
        <Row name="vatNumber" label="VAT number — optional" defaultValue={company.vatNumber ?? ""} error={result?.fieldErrors?.vatNumber} />
        <Field id="complete-company-industry" label="Industry" required error={result?.fieldErrors?.industry}>{(a11y) => <select {...a11y} className={selectClass} name="industry" defaultValue={company.industry}>{INDUSTRIES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>}</Field>
        <Field id="complete-company-size" label="Company size" required error={result?.fieldErrors?.size}>{(a11y) => <select {...a11y} className={selectClass} name="size" defaultValue={company.size}>{SIZES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>}</Field>
        <Field id="complete-company-country" label="Country" required error={result?.fieldErrors?.country}>{(a11y) => <select {...a11y} className={selectClass} name="country" defaultValue={company.country}>{COUNTRIES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>}</Field>
        <Row name="city" label="City" required defaultValue={company.city} autoComplete="address-level2" error={result?.fieldErrors?.city} />
        {result?.error && <p role="alert" className="u-meta sm:col-span-2 rounded-nested border border-danger-rule bg-danger/10 px-3 py-2 text-danger-ink">{result.error}</p>}
        <div className="mt-2 sm:col-span-2"><Button type="submit" disabled={pending}>{pending ? "Submitting…" : "Submit for verification"}</Button></div>
      </form>
    </Surface>
  );
}
