"use client";

import * as React from "react";
import Link from "next/link";
import { Button } from "@avenick/ui";
import { CONSENT_KEY, readStorageConsent, saveStorageConsent, type StorageConsentChoice } from "./consent-preferences";
import { DISMISSAL_KEY, HISTORY_KEY } from "@/components/discovery/history-storage";

const OPEN_EVENT = "avenick:open-cookie-preferences";

const COPY = {
  en: {
    eyebrow: "Privacy choices",
    title: "Choose how this browser remembers your visit",
    body: "Essential storage keeps sign-in, checkout and your cart working. With your permission, local preferences also remember recent catalogue activity for on-device recommendations. We do not use advertising cookies.",
    essential: "Essential only",
    functional: "Allow preferences",
    policy: "Cookie policy",
    settings: "Change cookie choices",
  },
  ar: {
    eyebrow: "خيارات الخصوصية",
    title: "اختر كيف يتذكر هذا المتصفح زيارتك",
    body: "يحافظ التخزين الأساسي على تسجيل الدخول والدفع والسلة. وبموافقتك، تحفظ التفضيلات المحلية نشاط الكتالوج الأخير لتقديم اقتراحات داخل جهازك. لا نستخدم ملفات تعريف ارتباط إعلانية.",
    essential: "الأساسي فقط",
    functional: "السماح بالتفضيلات",
    policy: "سياسة ملفات تعريف الارتباط",
    settings: "تغيير خيارات ملفات الارتباط",
  },
} as const;

function browserStore(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function CookieConsent() {
  const [visible, setVisible] = React.useState(false);
  const [openRequest, setOpenRequest] = React.useState(0);
  const title = React.useRef<HTMLHeadingElement>(null);
  const returnFocus = React.useRef<HTMLElement | null>(null);
  const [locale, setLocale] = React.useState<"en" | "ar">("en");

  React.useEffect(() => {
    const storage = browserStore();
    setLocale(document.documentElement.lang === "ar" ? "ar" : "en");
    setVisible(readStorageConsent(storage) === null);
    const open = () => {
      returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setVisible(true);
      setOpenRequest((request) => request + 1);
    };
    window.addEventListener(OPEN_EVENT, open);
    return () => window.removeEventListener(OPEN_EVENT, open);
  }, []);

  React.useEffect(() => {
    // Only an explicit settings request moves focus and scrolls to the notice.
    if (visible && openRequest > 0) title.current?.focus();
  }, [visible, openRequest]);

  const choose = (choice: StorageConsentChoice) => {
    const storage = browserStore();
    if (storage) {
      try {
        saveStorageConsent(storage, choice);
        if (choice === "essential") {
          storage.removeItem(HISTORY_KEY);
          storage.removeItem(DISMISSAL_KEY);
        }
      } catch {
        // A privacy-restricted browser may refuse storage. The choice still
        // applies to this page because discovery storage remains unavailable.
      }
    }
    setVisible(false);
    if (returnFocus.current?.isConnected) returnFocus.current.focus();
    returnFocus.current = null;
  };

  if (!visible) return null;
  const copy = COPY[locale];

  return (
    <section
      className="relative z-[1] mx-auto my-4 w-[calc(100%-2rem)] max-w-4xl rounded-shell border border-border bg-surface-1 p-4 shadow-lg sm:p-5"
      aria-labelledby="cookie-consent-title"
      aria-describedby="cookie-consent-description"
      role="region"
    >
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div className="max-w-2xl">
          <p className="u-eyebrow text-ink-3">{copy.eyebrow}</p>
          <h2 ref={title} tabIndex={-1} id="cookie-consent-title" className="u-focus u-h4 mt-1 rounded-nested text-ink-1">{copy.title}</h2>
          <p id="cookie-consent-description" className="u-body mt-2 text-ink-2">{copy.body}</p>
          <Link href="/cookies" className="u-focus mt-2 inline-flex rounded-nested text-sm font-medium text-primary-ink hover:underline">
            {copy.policy}
          </Link>
        </div>
        <div className="flex flex-col-reverse gap-2 sm:flex-row lg:shrink-0">
          <Button type="button" variant="secondary" onClick={() => choose("essential")}>{copy.essential}</Button>
          <Button type="button" variant="primary" onClick={() => choose("functional")}>{copy.functional}</Button>
        </div>
      </div>
    </section>
  );
}

function reopenCookiePreferences() {
  try {
    window.localStorage.removeItem(CONSENT_KEY);
  } catch {
    // Opening the panel still works when storage itself is unavailable.
  }
  window.dispatchEvent(new Event(OPEN_EVENT));
}

/** With `className` it is a plain button, for a row of links such as the footer. */
export function CookieSettingsButton({ isAr = false, className }: { isAr?: boolean; className?: string }) {
  const copy = COPY[isAr ? "ar" : "en"];
  if (className) {
    return (
      <button type="button" className={className} onClick={reopenCookiePreferences}>
        {copy.settings}
      </button>
    );
  }
  return (
    <Button type="button" variant="secondary" onClick={reopenCookiePreferences}>
      {copy.settings}
    </Button>
  );
}
