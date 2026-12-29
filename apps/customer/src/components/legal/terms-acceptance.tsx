"use client";

import { useId } from "react";
import Link from "next/link";
import { Checkbox } from "@avenick/ui";
import { useFieldError } from "@/components/b2b/validated-form";
import { termsCopy } from "./consent-copy";

const LINK = "u-focus rounded-nested font-medium text-primary-ink underline underline-offset-4";

/**
 * The acceptance tick on every form that creates or activates an account.
 * Unchecked until the person ticks it; posts `acceptTerms=on`. The server is
 * the gate, this is only the way to say yes.
 */
export function TermsAcceptance({
  locale,
  checked,
  onCheckedChange,
  error,
}: {
  locale?: string;
  checked?: boolean;
  onCheckedChange?: (checked: boolean) => void;
  error?: string;
}) {
  const id = useId();
  const fieldError = useFieldError("acceptTerms");
  const message = error || fieldError;
  const t = termsCopy(locale);

  return (
    <div>
      <div className="flex items-start gap-2.5">
        <Checkbox
          id={id}
          name="acceptTerms"
          checked={checked}
          onCheckedChange={(value) => onCheckedChange?.(value === true)}
          aria-required="true"
          aria-invalid={message ? true : undefined}
          aria-describedby={message ? `${id}-error` : undefined}
          className="mt-1"
        />
        <label htmlFor={id} className="u-body text-ink-2">
          {t.before}
          <Link href="/terms" target="_blank" aria-describedby={`${id}-newtab`} className={LINK}>{t.terms}</Link>
          {t.and}
          <Link href="/privacy" target="_blank" aria-describedby={`${id}-newtab`} className={LINK}>{t.privacy}</Link>
        </label>
        <span id={`${id}-newtab`} hidden>{t.newTab}</span>
      </div>
      {message ? (
        <p id={`${id}-error`} role="alert" className="u-meta mt-1 text-danger-ink">
          {message}
        </p>
      ) : null}
    </div>
  );
}
