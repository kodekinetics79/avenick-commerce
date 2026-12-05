"use client";

import * as React from "react";
import { useLocale, useTranslations } from "next-intl";
import { Building2, Check, Copy, Plus } from "lucide-react";
import { Button, Field, Input, Surface } from "@avenick/ui";
import { createCompanyAction, type CreateCompanyResult } from "./actions";

const COUNTRIES = ["AE", "SA", "QA", "KW", "OM", "BH"] as const;

function Row({
  name,
  label,
  required,
  error,
  ...input
}: { name: string; label: string; required?: boolean; error?: string } & React.ComponentProps<typeof Input>) {
  const id = `new-company-${name}`;
  return (
    <Field id={id} label={label} required={required} error={error}>
      {(a11y) => <Input {...a11y} name={name} required={required} {...input} />}
    </Field>
  );
}

export function CompanyCreateForm() {
  const t = useTranslations("adminShell.companyCreate");
  const locale = useLocale();
  const regionNames = React.useMemo(
    () => new Intl.DisplayNames([locale], { type: "region" }),
    [locale],
  );
  const [result, setResult] = React.useState<CreateCompanyResult | null>(null);
  const [pending, setPending] = React.useState(false);
  const [copied, setCopied] = React.useState(false);
  const formRef = React.useRef<HTMLFormElement>(null);
  const translated = (key?: string) => key ? t(key as never) : undefined;
  const fieldError = (name: string) =>
    translated(result?.fieldErrorCodes?.[name]) ?? result?.fieldErrors?.[name];

  async function submit(formData: FormData) {
    setPending(true);
    setResult(null);
    setCopied(false);
    try {
      const next = await createCompanyAction(formData);
      setResult(next);
      if (next.ok) formRef.current?.reset();
    } catch {
      setResult({ ok: false, error: t("errors.unreachable") });
    } finally {
      setPending(false);
    }
  }

  async function copyInvite() {
    if (!result?.inviteUrl) return;
    await navigator.clipboard.writeText(result.inviteUrl);
    setCopied(true);
  }

  return (
    <details id="add-company" className="group scroll-mt-4">
      <summary className="u-focus inline-flex cursor-pointer list-none items-center gap-2 rounded-nested border border-border-strong bg-surface-2 px-4 py-2.5 text-ui font-medium text-ink-1 shadow-[var(--elev-1)] marker:content-none">
        <Plus className="h-4 w-4" aria-hidden="true" /> {t("summary")}
      </summary>
      <Surface rung={2} className="mt-3 p-5 sm:p-6">
        <div className="mb-5 flex items-start gap-3">
          <Building2 className="mt-0.5 h-5 w-5 shrink-0 text-accent-ink" aria-hidden="true" />
          <div>
            <h2 className="u-h3 text-ink-1">{t("title")}</h2>
            <p className="u-meta mt-1 max-w-prose text-ink-2">
              {t("description")}
            </p>
          </div>
        </div>

        <form ref={formRef} action={submit} className="grid gap-x-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <Row name="companyName" label={t("fields.companyName")} required autoComplete="organization" error={fieldError("companyName")} />
          </div>
          <Row name="ownerFirstName" label={t("fields.ownerFirstName")} required autoComplete="given-name" error={fieldError("ownerFirstName")} />
          <Row name="ownerLastName" label={t("fields.ownerLastName")} required autoComplete="family-name" error={fieldError("ownerLastName")} />
          <div className="sm:col-span-2">
            <Row name="ownerEmail" label={t("fields.ownerEmail")} required type="email" autoComplete="email" error={fieldError("ownerEmail")} />
          </div>
          <Field id="new-company-country" label={t("fields.country")} required error={fieldError("country")}>
            {(a11y) => (
              <select {...a11y} name="country" required defaultValue="AE" className="h-11 w-full border border-input bg-surface-1 px-3 text-ui text-ink-1 outline-none focus-visible:ring-2 focus-visible:ring-ring">
                {COUNTRIES.map((value) => <option key={value} value={value}>{regionNames.of(value) ?? value}</option>)}
              </select>
            )}
          </Field>
          <Row name="city" label={t("fields.city")} required autoComplete="address-level2" error={fieldError("city")} />
          <div className="sm:col-span-2">
            <Row name="crNumber" label={t("fields.crNumber")} autoComplete="off" error={fieldError("crNumber")} />
          </div>

          {(result?.error || result?.errorCode) && (
            <p role="alert" className="u-meta sm:col-span-2 rounded-nested border border-danger-rule bg-danger/10 px-3 py-2 text-danger-ink">{translated(result.errorCode) ?? result.error}</p>
          )}

          {result?.ok && result.inviteUrl && (
            <div role="status" className="sm:col-span-2 rounded-nested border border-success-rule bg-success/10 p-4">
              <p className="u-ui font-medium text-success-ink">{t("success.created", { company: result.companyName ?? t("success.companyFallback") })}</p>
              <p className="u-meta mt-1 text-ink-2">
                {result.inviteKind === "accountSetup"
                  ? t("success.accountSetup")
                  : t("success.profileCompletion")}
              </p>
              <p className="u-meta mt-2 font-medium text-warning-ink">
                {t("success.securityWarning")}
              </p>
              <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                <Input aria-label={t("success.linkLabel")} readOnly value={result.inviteUrl} className="font-mono text-xs" />
                <Button type="button" variant="secondary" onClick={copyInvite} className="shrink-0">
                  {copied ? <Check className="h-4 w-4" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
                  {copied ? t("success.copied") : t("success.copy")}
                </Button>
              </div>
            </div>
          )}

          <div className="mt-2 sm:col-span-2">
            <Button type="submit" disabled={pending}>{pending ? t("creating") : t("submit")}</Button>
          </div>
        </form>
      </Surface>
    </details>
  );
}
