"use client";
import { useEffect, useRef, useState } from "react";
import { Button } from "./button";

const COPY = {
  en: {
    label: "Terms update",
    before: "Please review our ",
    terms: "Terms of Service",
    and: " and ",
    privacy: "Privacy Policy",
    after: " and confirm you agree.",
    agree: "I agree",
    failed: "That did not save. Please try again.",
  },
  ar: {
    label: "تحديث الشروط",
    before: "يرجى مراجعة ",
    terms: "شروط الخدمة",
    and: " و",
    privacy: "سياسة الخصوصية",
    after: " وتأكيد موافقتك.",
    agree: "أوافق",
    failed: "تعذّر الحفظ. يرجى المحاولة مرة أخرى.",
  },
};

/** In the page flow, never over it: nothing is blocked while it is unanswered. */
export function TermsUpdateBanner({
  locale,
  termsHref,
  privacyHref,
  accept,
}: {
  locale: string;
  termsHref: string;
  privacyHref: string;
  accept: () => Promise<boolean>;
}) {
  const [state, setState] = useState<"asking" | "saving" | "failed" | "agreed">("asking");
  const banner = useRef<HTMLElement>(null);
  const agreed = state === "agreed";

  // A shell exactly one screen tall subtracts this, or the banner pushes its
  // foot off the screen. Measured, because the sentence wraps on a phone.
  useEffect(() => {
    const node = banner.current;
    if (!node) return;
    const root = document.documentElement.style;
    const observer = new ResizeObserver(() => root.setProperty("--terms-banner-height", `${node.offsetHeight}px`));
    observer.observe(node);
    return () => {
      observer.disconnect();
      root.removeProperty("--terms-banner-height");
    };
  }, [agreed]);

  if (agreed) return null;
  const copy = COPY[locale === "ar" ? "ar" : "en"];
  const link = "u-focus rounded-nested font-medium text-primary-ink underline";

  async function agree() {
    setState("saving");
    setState((await accept().catch(() => false)) ? "agreed" : "failed");
  }

  return (
    <aside ref={banner} aria-label={copy.label} className="relative z-[1] border-b border-border bg-surface-1 px-4 py-2">
      <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-center gap-x-4 gap-y-2 text-center text-sm text-ink-2">
        <p>
          {copy.before}
          <a className={link} href={termsHref}>{copy.terms}</a>
          {copy.and}
          <a className={link} href={privacyHref}>{copy.privacy}</a>
          {copy.after}
        </p>
        <Button size="sm" variant="secondary" disabled={state === "saving"} onClick={agree}>{copy.agree}</Button>
        {state === "failed" && <p role="alert" className="w-full">{copy.failed}</p>}
      </div>
    </aside>
  );
}
