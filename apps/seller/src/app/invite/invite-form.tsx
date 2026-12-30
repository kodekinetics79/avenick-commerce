"use client";

import * as React from "react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { Button, Input } from "@avenick/ui";
import { acceptInviteAction } from "./actions";

const FIELDS = ["firstName", "lastName", "password", "acceptTerms"] as const;

export function InviteForm({ token, email, termsUrl }: { token: string; email: string; termsUrl: string | null }) {
  const t = useTranslations("sellerTeam");
  const locale = useLocale();
  const [done, setDone] = React.useState(false);
  const [error, setError] = React.useState("");
  const [invalid, setInvalid] = React.useState<string[]>([]);
  const [pending, startTransition] = React.useTransition();

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    setError("");
    setInvalid([]);
    startTransition(async () => {
      try {
        const result = await acceptInviteAction({
          token,
          firstName: String(data.get("firstName") ?? ""),
          lastName: String(data.get("lastName") ?? ""),
          password: String(data.get("password") ?? ""),
          language: locale === "ar" ? "AR" : "EN",
          acceptTerms: data.get("acceptTerms") === "on",
        });
        if (result.ok) return setDone(true);
        setInvalid(result.fields ?? []);
        setError(t(`accept.errors.${result.error}`));
        const first = FIELDS.find((field) => result.fields?.includes(field));
        if (first) form.querySelector<HTMLInputElement>(`[name="${first}"]`)?.focus();
      } catch {
        setError(t("accept.errors.failed"));
      }
    });
  }

  if (done) {
    return (
      <div className="space-y-4">
        <p role="status" className="u-ui text-ink-1">{t("accept.done")}</p>
        <Button asChild>
          <Link href="/login">{t("accept.signIn")}</Link>
        </Button>
      </div>
    );
  }

  const fieldError = (field: (typeof FIELDS)[number]) =>
    invalid.includes(field) ? t(`accept.fieldErrors.${field}`) : undefined;

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      {/* Present so a password manager files the new password under the address. */}
      <input type="email" name="email" value={email} autoComplete="username" readOnly hidden />
      <div className="grid gap-3 sm:grid-cols-2">
        <Input name="firstName" label={t("accept.firstName")} autoComplete="given-name" error={fieldError("firstName")} required />
        <Input name="lastName" label={t("accept.lastName")} autoComplete="family-name" error={fieldError("lastName")} required />
      </div>
      <Input
        name="password"
        type="password"
        label={t("accept.password")}
        hint={t("accept.passwordHint")}
        error={fieldError("password")}
        autoComplete="new-password"
        required
      />
      <div>
        <label className="u-ui flex min-h-6 items-start gap-2.5 text-ink-1">
          <input
            type="checkbox"
            name="acceptTerms"
            required
            aria-invalid={invalid.includes("acceptTerms") || undefined}
            aria-describedby={invalid.includes("acceptTerms") ? "invite-terms-error" : undefined}
            className="u-focus mt-0.5 h-5 w-5 shrink-0 accent-primary"
          />
          <span>
            {t.rich("accept.acceptTerms", {
              link: (chunks) =>
                termsUrl ? (
                  <a href={termsUrl} target="_blank" rel="noopener noreferrer" className="u-focus rounded-nested font-medium text-primary-ink hover:underline">
                    {chunks}
                  </a>
                ) : (
                  <>{chunks}</>
                ),
            })}
          </span>
        </label>
        {invalid.includes("acceptTerms") && (
          <p id="invite-terms-error" className="u-meta mt-1 text-danger-ink">{t("accept.fieldErrors.acceptTerms")}</p>
        )}
      </div>
      {error && <p role="alert" className="u-ui text-danger-ink">{error}</p>}
      <Button type="submit" className="w-full" loading={pending}>
        {t("accept.submit")}
      </Button>
    </form>
  );
}
